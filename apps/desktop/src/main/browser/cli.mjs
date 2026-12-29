#!/usr/bin/env node

const help = `iipark browser <command> [--page <id>]
  goto --url <url>
  tab new [--url <url>]  |  tab list  |  tab switch --page <id>  |  tab close [--page <id>]
  snapshot [-i|--interactive] [--compact]
  click|hover --element @e1
  fill|type|select --element @e1 --value <text>
  keypress --key <key>
  scroll --direction up|down [--amount <pixels>]
  get --property title|url|text [--element @e1]
  back  |  forward  |  reload
  screenshot [--path <new-file.jpg>]
  help`

const methods = {
  goto: ['url'],
  tabNew: ['url?'], tabList: [], tabSwitch: [], tabClose: [],
  snapshot: ['interactive?', 'compact?'],
  click: ['element'], hover: ['element'],
  fill: ['element', 'value'], type: ['element', 'value'], select: ['element', 'value'],
  keypress: ['key'], scroll: ['direction', 'amount?'], get: ['property', 'element?'],
  back: [], forward: [], reload: [], screenshot: ['path?']
}

async function request(method, params) {
  const path = process.env.IIPARK_BROWSER_SOCKET
  const authToken = process.env.IIPARK_BROWSER_TOKEN
  if (!path || !authToken) throw new Error('当前任务未连接园区浏览器')
  const { createConnection } = await import('node:net')
  const { randomUUID } = await import('node:crypto')
  const id = randomUUID()
  const socket = createConnection({ path })
  socket.setEncoding('utf8')
  socket.setTimeout(45000, () => socket.destroy(new Error('网页操作超时')))
  try {
    socket.write(JSON.stringify({ id, authToken, method: 'browser.' + method, params }) + '\n')
    let response = ''
    for await (const chunk of socket) {
      response += chunk
      const end = response.indexOf('\n')
      if (end < 0) continue
      const reply = JSON.parse(response.slice(0, end))
      if (reply.id !== id) throw new Error('浏览器响应与本次请求不匹配')
      if (reply.error) throw new Error(reply.error)
      return reply.result
    }
    throw new Error('浏览器连接已关闭')
  } finally {
    socket.destroy()
  }
}

async function main(args) {
  if (args[0] === 'browser') args.shift()
  if (!args.length || ['help', '--help', '-h'].includes(args[0])) return console.log(help)
  const { parseArgs } = await import('node:util')
  let method = args.shift()
  if (method === 'tab') {
    const action = args.shift()
    if (!['new', 'list', 'switch', 'close'].includes(action)) throw new Error(help)
    method = 'tab' + action[0].toUpperCase() + action.slice(1)
  }
  if (!Object.hasOwn(methods, method)) throw new Error(help)
  const options = { page: { type: 'string' } }
  for (const field of methods[method]) {
    const name = field.replace(/\?$/, '')
    options[name] = name === 'interactive' ? { type: 'boolean', short: 'i' }
      : { type: name === 'compact' ? 'boolean' : 'string' }
  }
  const { values } = parseArgs({ args, options })
  for (const field of methods[method]) {
    if (!field.endsWith('?') && values[field] === undefined) throw new Error('缺少 --' + field)
  }
  const { path, ...params } = values
  if (params.amount !== undefined) {
    params.amount = Number(params.amount)
    if (!Number.isSafeInteger(params.amount) || params.amount <= 0) throw new Error('--amount 需要正整数')
  }
  if (method === 'get' && !['title', 'url', 'text'].includes(params.property)) {
    throw new Error('--property 支持 title、url 或 text')
  }
  if (method === 'screenshot' && path && /\.png$/i.test(path)) {
    params.format = 'png'
  }
  const result = await request(method, params)
  if (method === 'screenshot') {
    const { writeFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { randomUUID } = await import('node:crypto')
    const isPng = result?.mimeType === 'image/png'
    const ext = isPng ? '.png' : '.jpg'
    let targetPath = path
    if (targetPath) {
      if (!isPng && /\.png$/i.test(targetPath)) {
        targetPath = targetPath.replace(/\.png$/i, '.jpg')
      } else if (isPng && /\.jpe?g$/i.test(targetPath)) {
        targetPath = targetPath.replace(/\.jpe?g$/i, '.png')
      }
    }
    const file = targetPath ? resolve(targetPath) : resolve(tmpdir(), 'iipark-' + randomUUID() + ext)
    if (!result?.image) throw new Error('未收到网页截图')
    await writeFile(file, Buffer.from(result.image, 'base64'), { flag: 'wx', mode: 0o600 })
    console.log(file)
  } else if (result !== undefined) {
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2))
  }
}

main(process.argv.slice(2)).catch(err => {
  console.error(err.message)
  process.exitCode = 1
})
