// From apps/desktop: node test/main-display-audit.mjs [--details]
// Inventory only. Matching a literal is not proof it reaches the desktop.
import ts from 'typescript'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const base = fileURLToPath(new URL('..', import.meta.url))
const all = new Map()
const calls = new Map()
const seen = new Set()
const detail = process.argv.includes('--details')
const marked = /^(uiError|uiException|uiText|uiFailure|installError|manualReason|cliFailure|installFailure|browserActionLabel|subagentLabel|appearanceError|workProfileError|mainNoticeText)$/
// This runs without loading Electron, app services or user data. Check literal
// call sites (including both arms of a ternary) against the source catalog.
// Dynamic label tables and runtime IPC dispatch are exercised by main-display.test.ts.
const catalog = new Map()
const checked = new Set()
let sites = 0
const source = readFileSync(path.join(base, 'src/shared/messages/main.ts'), 'utf8')
const dictionary = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true)
function collect(node) {
  if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && node.name.text.startsWith('main.')) {
    const key = node.name.text.slice(5)
    if (catalog.has(key)) throw new Error('Duplicate key ' + key)
    catalog.set(key, node.initializer.getText().includes('{{value}}'))
  }
  ts.forEachChild(node, collect)
}
collect(dictionary)
if (!catalog.size) throw new Error('Missing main catalog')
function checkCall(node, name, tree) {
  const fn = node.expression.getText()
  if (!/^(uiError|uiException|manualReason|uiText|uiFailure|mainNoticeText|installError|cliFailure)$/.test(fn)) return
  const keyIndex = fn === 'mainNoticeText' || fn === 'cliFailure' ? 1 : 0
  const hasValue = node.arguments.length > keyIndex + (fn === 'uiError' ? 2 : 1)
  function verify(key) {
    if (!key) return
    if (ts.isConditionalExpression(key)) {
      verify(key.whenTrue)
      verify(key.whenFalse)
    } else if (ts.isStringLiteralLike(key)) {
      const slot = catalog.get(key.text)
      if (slot === undefined || slot !== hasValue) {
        const line = tree.getLineAndCharacterOfPosition(key.getStart()).line + 1
        throw new Error(name + ':' + line + ' ' + key.text + (slot === undefined ? ' unknown key' : ' wrong argument count'))
      }
      sites++
      checked.add(key.text)
    }
  }
  verify(node.arguments[keyIndex])
}
function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (/^(messages|i18n-locales)$/.test(entry.name)) continue
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(file)
    else if (/\.(?:ts|mjs)$/.test(file) && !/(?:^|\/)(?:i18n|native-messages)\.ts$/.test(file)) yield file
  }
}
function classify(file, text, nodes) {
  if (nodes.some(n => ts.isCallExpression(n) && marked.test(n.expression.getText()))) return 'marked-original'
  if (nodes.some(n => ts.isCallExpression(n) && /^console\./.test(n.expression.getText()))) return 'log'
  if (file.startsWith('protocol/')) return 'protocol'
  if (file.startsWith('connector/')) return 'connector'
  if (file === 'shared/main-display.ts') return 'system-template'
  if (file.startsWith('shared/')) return 'shared'
  if (/\/(skill-|.*accounts|agy-credentials|quota|external-agents|agent-environment|providers)/.test(file)) return 'skills-accounts-provider'
  if (/mock/.test(file)) return 'fixtures'
  if (/\/(?:subagent-mcp-server|work-items|owner-feedback|office-turn-tools|browser\/(?:cli|automation|commands|transport))/.test(file)) return 'tools'
  if (file.endsWith('/worktrees/project-matcher.ts')) return 'matching'
  if (file.endsWith('/agents/engine.ts')) return 'engine'
  if (/^main\/company\//.test(file)) return 'company'
  if (/^main\/agents\//.test(file)) return 'adapters-transport'
  return 'other'
}
for (const [scope, relative] of Object.entries({
  main: 'src/main', shared: 'src/shared', protocol: '../../packages/protocol/src', connector: '../../packages/connector/src'
})) {
  const root = path.resolve(base, relative)
  const unique = new Set()
  for (const file of sources(root)) {
    const name = scope + '/' + path.relative(root, file)
    const tree = ts.createSourceFile(name, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    function visit(node) {
      if (ts.isCallExpression(node) && marked.test(node.expression.getText())) {
        checkCall(node, name, tree)
        calls.set(name, (calls.get(name) ?? 0) + 1)
      }
      if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
        const text = ts.isTemplateExpression(node) ? node.getText().slice(1, -1) : node.text
        const parents = []
        for (let n = node.parent; n && !ts.isStatement(n); n = n.parent) parents.push(n)
        const han = /\p{Script=Han}/u.test(text)
        const error = parents.some(n => (ts.isNewExpression(n) && /Error$/.test(n.expression.getText())) ||
          (ts.isPropertyAssignment(n) && /^(error|message|reason|warning|manualReason|cliError)$/.test(n.name.getText())))
        if (han || (error && /[a-z]{2,} [A-Za-z]/i.test(text))) {
          unique.add(text)
          const group = classify(name, text, parents)
          const key = group + '\0' + text
          if (!seen.has(key)) {
            seen.add(key)
            const count = all.get(group) ?? { han: 0, otherError: 0 }
            count[han ? 'han' : 'otherError']++
            all.set(group, count)
            if (detail) console.log(group, name + ':' + (tree.getLineAndCharacterOfPosition(node.getStart()).line + 1),
              text.replaceAll('\0', '␀').replace(/\s+/g, ' ').slice(0, 96))
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(tree)
  }
  console.log(scope, 'unique', unique.size, 'Han', [...unique].filter(t => /\p{Script=Han}/u.test(t)).length)
}
console.table(Object.fromEntries(all))
console.log('notice calls', [...calls.values()].reduce((a, b) => a + b, 0), 'files', calls.size)
if (detail) console.table(Object.fromEntries(calls))
console.log('catalog', catalog.size, 'dynamic rows', [...catalog.values()].filter(Boolean).length,
  'literal key references checked', sites, 'distinct', checked.size)
