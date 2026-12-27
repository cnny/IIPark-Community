import { deflateSync } from 'node:zlib'
import { nativeImage, type NativeImage } from 'electron'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0)
  return Buffer.concat([len, typeBytes, data, crc])
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    raw[rowStart] = 0
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1)
  }
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0))
  ])
}

function setPixel(
  rgba: Uint8Array,
  size: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number
): void {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return
  const idx = (y * size + x) * 4
  const srcA = a / 255
  const dstA = rgba[idx + 3]! / 255
  const outA = srcA + dstA * (1 - srcA)
  if (outA <= 0) return
  rgba[idx] = Math.round((r * srcA + rgba[idx]! * dstA * (1 - srcA)) / outA)
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1]! * dstA * (1 - srcA)) / outA)
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2]! * dstA * (1 - srcA)) / outA)
  rgba[idx + 3] = Math.round(outA * 255)
}

// Pixel-aligned template for the menu bar: towers, crown and two eyes in the visor.
const IIPARK_GLYPH = [
  '..................',
  '..................',
  '..#.#...##...#.#..',
  '..###.#.##.#.###..',
  '...##.######.##...',
  '...##........##...',
  '..##############..',
  '..###........###..',
  '.##...##..##...##.',
  '.##...##..##...##.',
  '.##...##..##...##.',
  '.##...##..##...##.',
  '..###........###..',
  '..##############..',
  '...############...',
  '.....########.....',
  '..................',
  '..................'
]

function renderIIParkGlyph(
  size: number,
  fg: [number, number, number],
  options: { connectedDot?: boolean; background?: [number, number, number] } = {}
): Buffer {
  const rgba = new Uint8Array(size * size * 4)
  const sub = 4
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bgHits = 0
      let fgHits = 0
      let dotHits = 0
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const u = (x + (sx + 0.5) / sub) / size
          const v = (y + (sy + 0.5) / sub) / size
          if (options.background) {
            const margin = 0.06
            const radius = 0.22
            const cx = Math.min(Math.max(u, margin + radius), 1 - margin - radius)
            const cy = Math.min(Math.max(v, margin + radius), 1 - margin - radius)
            if ((u - cx) ** 2 + (v - cy) ** 2 <= radius ** 2) bgHits++
          }
          const gu = options.background ? (u - 0.14) / 0.72 : u
          const gv = options.background ? (v - 0.14) / 0.72 : v
          const row = IIPARK_GLYPH[Math.floor(gv * IIPARK_GLYPH.length)]
          if (row?.[Math.floor(gu * row.length)] === '#') fgHits++
          if (options.connectedDot && (u - 0.84) ** 2 + (v - 0.2) ** 2 <= 0.12 ** 2) {
            dotHits++
          }
        }
      }
      const samples = sub * sub
      if (options.background && bgHits > 0) {
        setPixel(rgba, size, x, y, ...options.background, Math.round((bgHits / samples) * 255))
      }
      if (fgHits > 0) {
        setPixel(rgba, size, x, y, ...fg, Math.round((fgHits / samples) * 255))
      }
      if (options.connectedDot && dotHits > 0) {
        setPixel(rgba, size, x, y, 16, 185, 129, Math.round((dotHits / samples) * 255))
      }
    }
  }
  return encodeRgbaPng(size, size, rgba)
}

export function createTrayIcon(connected: boolean): NativeImage {
  const isMac = process.platform === 'darwin'
  const fg: [number, number, number] = isMac ? [0, 0, 0] : connected ? [15, 23, 42] : [100, 116, 139]
  const image = nativeImage.createEmpty()
  image.addRepresentation({
    scaleFactor: 1,
    width: 18,
    height: 18,
    buffer: renderIIParkGlyph(18, fg, { connectedDot: !isMac && connected })
  })
  image.addRepresentation({
    scaleFactor: 2,
    width: 36,
    height: 36,
    buffer: renderIIParkGlyph(36, fg, { connectedDot: !isMac && connected })
  })
  if (isMac) image.setTemplateImage(true)
  return image
}
