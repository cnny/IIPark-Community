import { uiFailure } from '../ui-error.js'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { RESPONSE_MEDIA_TYPES } from '../../shared/attachments.js'
import type { WorkspacePreview } from '../../shared/workspace-panel.js'
import { verifiedPath } from '../agents/project-mount-guard.js'
import { readWorkspaceFilePreview } from './inspector.js'

export const previewScheme = 'iipark-preview'
const assets: Record<string, string> = {
  ...RESPONSE_MEDIA_TYPES,
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf'
}

type Grant = { file: string; directory: string; html: boolean; authorize: () => Promise<void> }
const grants = new Map<string, Grant>()
export function releasePreview(url: string) {
  if (typeof url !== 'string' || !URL.canParse(url)) return
  grants.delete(new URL(url).hostname)
}
export function clearPreviews() {
  grants.clear()
}

export async function previewFile(root: string, pathName: string, authorize: Grant['authorize'], allowAssets = true): Promise<WorkspacePreview> {
  const file = verifiedPath(root, path.resolve(root, pathName), 'file')
  if (!file || path.relative(root, file).split(path.sep).includes('.git')) {
    return { ok: false, path: pathName, name: path.basename(pathName), kind: 'binary', size: 0, ...uiFailure('fileMissing') }
  }
  const name = path.basename(file)
  const mimeType = RESPONSE_MEDIA_TYPES[path.extname(name).toLowerCase()]
  const media = !!mimeType
  const preview: WorkspacePreview = media
    ? { ok: true, path: file, name, kind: mimeType.startsWith('image/') ? 'image' : 'binary', size: (await stat(file)).size, mimeType }
    : await readWorkspaceFilePreview(root, file)
  await authorize()
  const html = preview.kind === 'html' && !preview.truncated && !!preview.content
  if (!media && !html) return preview
  const token = randomUUID()
  const origin = previewScheme + '://' + token
  const url = origin + '/' + encodeURIComponent(name)
  grants.set(token, { file, directory: path.dirname(file), html: html && allowAssets, authorize })
  if (html) {
    // Opaque srcdoc sandbox plus an unguessable, directory-scoped origin. No file:// access.
    const policy = [
      "default-src 'none'", "form-action 'none'", 'base-uri ' + origin,
      "script-src 'unsafe-inline' " + origin, "style-src 'unsafe-inline' " + origin,
      'font-src data: ' + origin, 'img-src data: blob: ' + origin, 'media-src data: blob: ' + origin
    ].join('; ')
    preview.document = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
      policy + '"><meta name="referrer" content="no-referrer"><base href="' + origin + '/">' + preview.content
  }
  preview.url = url
  return preview
}

// Deliver video by byte range without buffering it in IPC. HTML can only reference local
// static assets below its own directory, never a sibling project, dotfile, or arbitrary URL.
export async function servePreview(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    const grant = grants.get(url.hostname)
    if (!grant || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    await grant.authorize()
    const relative = decodeURIComponent(url.pathname.slice(1))
    if (grant.html && relative.split(/[\\/]/).some(part => part.startsWith('.'))) return new Response(null, { status: 403 })
    const target = path.resolve(grant.directory, relative)
    const mime = assets[path.extname(target).toLowerCase()]
    if (!mime || (!grant.html && target !== grant.file) || verifiedPath(grant.directory, target, 'file') !== target) {
      return new Response(null, { status: 403 })
    }
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let streaming = false
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.nlink !== 1) return new Response(null, { status: 403 })
      const size = info.size
      const headers = new Headers({
        'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox"
      })
      const range = request.headers.get('range')
      let start = 0
      let end = size - 1
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range)
        if (match) {
          start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
          if (match[1] && match[2]) end = Math.min(end, Number(match[2]))
        }
        if (!match || start > end) {
          headers.set('Content-Range', 'bytes */' + size)
          return new Response(null, { status: 416, headers })
        }
        headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
      }
      headers.set('Content-Length', String(end - start + 1))
      const init = { status: range ? 206 : 200, headers }
      if (request.method === 'HEAD' || !size) return new Response(null, init)
      const stream = handle.createReadStream({ start, end })
      const result = new Response(Readable.toWeb(stream) as ReadableStream, init)
      streaming = true
      return result
    } finally {
      if (!streaming) await handle.close()
    }
  } catch {
    return new Response(null, { status: 404 })
  }
}
