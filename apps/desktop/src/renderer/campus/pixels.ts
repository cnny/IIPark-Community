import { t as tr, useLanguage } from '../state/i18n.js'
import { OFFICE_RADIUS } from './campusScene.js'
import { agentName, isAgentKind } from '@iipark/protocol/agents'
import { createElement, useEffect, useRef } from 'react'
import {
  BookOpen, Bot, Check, ClipboardCheck, Crown, ExternalLink, Folder, FolderOpen, GitBranch,
  Layers, Maximize2, MessageSquare, MessagesSquare, Minimize2, Palette, Pause, Play,
  Plus, RefreshCw, Send, Settings, Terminal, Trash2, Undo2, UsersRound
} from 'lucide-react'
import {
  BOSS_ID,
  DEFAULT_BOSS_AVATAR,
  DEFAULT_EMPLOYEE_AVATAR,
  DEFAULT_SECRETARY_AVATAR,
  type AvatarSpec,
  type DeskProp,
  type EscalationTone,
  type MeetingBody,
  type MeetingSummary,
  type PaletteKey,
  type PersonActivity
} from '../../shared/company.js'
import type { AgentKind } from '../../shared/types.js'
import { OFFICE_AISLE_U, GATE_JUNCTION, GATE, project } from '../../shared/landmarkPaths.js'
import {
  bodyArt, bodyFrame, bodyExtent, replacesBody, sceneBody, portraitArt, portraitCanvas, animatedDrawing,
  spriteId, paintBody, drawCustomPortrait, openFloor, focusOnBoss
} from './edition-pixels.js'
export * from './edition-pixels.js'
import { meetingChairs, meetingTableSeats, type MeetingFacing } from './meetingSeats.js'
import { meetingActivity } from './meetingActivity.js'
import { drawClouds, skyColor, type PaintedLight as CampusLight } from './weatherArt.js'

// ─── Shared Pixel Constants & Palettes ─────────────────────────────────────

export const brandLogo = new URL('../../../assets/iipark-logo-ui.png', import.meta.url).href
export const INK = '#382639'
const SHADE = '#85453d'
const TIMBER = '#ae5a37'
const WOOD = '#e49355'
const LIP = '#ffd389'
const LIGHT = '#fff7d6'
const BRASS = '#ffb236'
const DARK = '#202839'
const JADE = '#24877e'
const MOSS = '#164b5c'
const EDGE = '#80d89e'
const GRAPHITE = '#101c31'
const ALUMINUM = '#73849e'
const AQUA = '#91f8ed'

const FOLIAGE = ['#194748', '#267452', '#69ad48', '#cde962'] as const
const FOLDER_COLORS = ['#ff534d', '#ffbf23', '#35de8c'] as const

export const STUDIO_PIGMENTS: readonly [string, string, string][] = [
  ['#f99b51', '#924630', '#ffc680'],
  ['#d794ff', '#704f95', '#fac9ff'],
  ['#54d5ca', '#277975', '#baffd7'],
  ['#fa777d', '#983e5d', '#ffb787'],
  ['#75b0f8', '#3d61a3', '#b6d5ff'],
  ['#eaca6c', '#a56f43', '#fff1b0']
]

const PALETTE_RAMPS: Record<
  PaletteKey,
  { hair: [string, string, string, string]; coat: string; accent: string }
> = {
  teal: {
    hair: ['#175169', '#227e8a', '#3abaaf', '#8ff6d3'],
    coat: '#208783',
    accent: '#84f2d1'
  },
  amber: {
    hair: ['#7c4128', '#bc692f', '#edab49', '#ffe194'],
    coat: '#c67d2d',
    accent: '#ffd18a'
  },
  rose: {
    hair: ['#562c44', '#8e426c', '#cf6b91', '#ffb5c2'],
    coat: '#b5455a',
    accent: '#ffadbc'
  },
  navy: {
    hair: ['#1d2842', '#2f456e', '#5274a8', '#9ec0eb'],
    coat: '#3567a8',
    accent: '#91c3ff'
  },
  moss: {
    hair: ['#1f4638', '#326f55', '#58a378', '#a9e6b8'],
    coat: '#3d875c',
    accent: '#95ebb4'
  },
  plum: {
    hair: ['#422649', '#77458c', '#aa74c9', '#e5c2ff'],
    coat: '#6b53a6',
    accent: '#d8b4ff'
  },
  rust: {
    hair: ['#6e2c2e', '#b54632', '#e87843', '#ffc078'],
    coat: '#bf5c34',
    accent: '#ffba82'
  },
  ink: {
    hair: ['#1a1e34', '#2c3350', '#4d587c', '#93a2c4'],
    coat: '#2a4158',
    accent: '#b4c9e4'
  }
}

const SKIN_TONES: readonly { base: string; shadow: string; blush: string; light: string }[] = [
  { base: '#ffcfad', shadow: '#e0896b', blush: '#f69982', light: '#fff4db' },
  { base: '#f3be93', shadow: '#cc7a55', blush: '#e68b72', light: '#ffe8ce' },
  { base: '#d99164', shadow: '#a4573d', blush: '#d0715a', light: '#f4c49c' },
  { base: '#ad6b46', shadow: '#7b3e28', blush: '#b15946', light: '#d69870' }
]

export function engineColor(agentType?: AgentKind | string): string {
  switch (agentType) {
    case 'codex':
      return '#3da7ff'
    case 'claude':
      return '#ff8139'
    case 'antigravity':
    case 'gemini':
      return '#b180ff'
    case 'hermes': return '#efb753'
    case 'cursor': return '#b3c9df'
    case 'opencode': return '#64cdb1'
    case 'kimi': return '#67c9ff'
    case 'workbuddy': return '#f59383'
    case 'qoder': return '#9bd878'
    case 'copilot': return '#939ffa'
    case 'kiro': return '#d997e8'
    default:
      return '#4fe3c1'
  }
}

export function engineLabel(agentType?: AgentKind | string): string {
  if (isAgentKind(agentType)) return agentName(agentType)
  return agentType === 'gemini' ? 'Gemini' : agentType || 'Agent'
}

export function toneToFolderIndex(tone?: EscalationTone): 0 | 1 | 2 {
  if (tone === 'red') return 0
  if (tone === 'gold') return 1
  return 2
}

// ─── Deterministic PRNG & Math Helpers ─────────────────────────────────────

const { sin, cos, round, floor, PI } = Math
export const clamp01 = (t: number) => Math.min(1, Math.max(0, t))
export const easeSmooth = (t: number) => {
  const c = clamp01(t)
  return c * c * (3 - 2 * c)
}

export { GATE, project }

function createRng(initialSeed: number) {
  let s = initialSeed
  return (n: number) => {
    s = (s * 16807) % 2147483647
    return floor((s / 2147483647) * n)
  }
}

// ─── Low-Level Pixel Canvas Drawing Primitives ─────────────────────────────

function makeOffscreen(
  w: number,
  h: number,
  fn: (ctx: CanvasRenderingContext2D) => void
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.lineWidth = 1
  fn(ctx)
  return canvas
}

export function rect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string | CanvasGradient
) {
  ctx.fillStyle = fill
  ctx.fillRect(round(x), round(y), round(w), round(h))
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, fill: string) {
  rect(ctx, x, y, 1, 1, fill)
}

export function at(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  fn: () => void,
  s = 1
) {
  ctx.save()
  ctx.translate(round(x), round(y))
  ctx.scale(s, s)
  fn()
  ctx.restore()
}

export function line(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  x2: number,
  y2: number,
  col: string,
  w = 1
) {
  const n = Math.max(Math.abs(x2 - x), Math.abs(y2 - y), 1)
  ctx.fillStyle = col
  const size = round(w)
  for (let i = 0; i <= n; i++) {
    ctx.fillRect(round(x + ((x2 - x) * i) / n), round(y + ((y2 - y) * i) / n), size, size)
  }
}

function box(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  outline = INK,
  hi?: string
) {
  rect(ctx, x, y, w, h, outline)
  rect(ctx, x + 1, y + 1, w - 2, h - 2, fill)
  if (hi) rect(ctx, x + 1, y + 1, w - 2, 1, hi)
}

export function bevel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string
) {
  rect(ctx, x + 2, y, w - 4, h, fill)
  rect(ctx, x, y + 2, w, h - 4, fill)
  rect(ctx, x + 1, y + 1, w - 2, h - 2, fill)
}

export function oval(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  fill: string
) {
  ctx.fillStyle = fill
  for (let i = -ry; i <= ry; i++) {
    const r = round(rx * Math.sqrt(Math.max(0, 1 - (i / (ry + 0.35)) ** 2)))
    ctx.fillRect(round(x - r), round(y + i), r * 2 + 1, 1)
  }
}

const HALO_SPRITE_SIZE = 64
const MAX_HALO_SPRITES = 64
const haloSpriteCache = new Map<string, HTMLCanvasElement>()

function getHaloSprite(col: string): HTMLCanvasElement {
  let sprite = haloSpriteCache.get(col)
  if (sprite) {
    haloSpriteCache.delete(col)
    haloSpriteCache.set(col, sprite)
    return sprite
  }
  if (haloSpriteCache.size >= MAX_HALO_SPRITES) {
    const oldest = haloSpriteCache.entries().next().value
    if (oldest) {
      releaseCanvas(oldest[1])
      haloSpriteCache.delete(oldest[0])
    }
  }
  sprite = document.createElement('canvas')
  sprite.width = HALO_SPRITE_SIZE
  sprite.height = HALO_SPRITE_SIZE
  const ink = sprite.getContext('2d')
  if (ink) {
    const half = HALO_SPRITE_SIZE / 2
    const grad = ink.createRadialGradient(half, half, 0, half, half, half)
    grad.addColorStop(0, col)
    grad.addColorStop(1, col.slice(0, 7) + '00')
    ink.fillStyle = grad
    ink.fillRect(0, 0, HALO_SPRITE_SIZE, HALO_SPRITE_SIZE)
  }
  haloSpriteCache.set(col, sprite)
  return sprite
}

export function halo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  col: string
) {
  if (r <= 0) return
  const sprite = getHaloSprite(col)
  const prevSmooth = ctx.imageSmoothingEnabled
  if (!prevSmooth) ctx.imageSmoothingEnabled = true
  ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2)
  if (!prevSmooth) ctx.imageSmoothingEnabled = false
}

export function star(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  col: string,
  n = 3
) {
  rect(ctx, x - n, y, n * 2 + 1, 1, col)
  rect(ctx, x, y - n, 1, n * 2 + 1, col)
  if (n >= 3) rect(ctx, x - 1, y - 1, 3, 3, col)
  dot(ctx, x, y, '#fffef1')
}

function face(
  ctx: CanvasRenderingContext2D,
  points: readonly [number, number][],
  col: string
) {
  ctx.beginPath()
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.closePath()
  ctx.fillStyle = col
  ctx.fill()
}

export function strokeC(
  ctx: CanvasRenderingContext2D,
  a: readonly [number, number],
  b: readonly [number, number],
  c: string,
  w = 1
) {
  line(ctx, a[0], a[1], b[0], b[1], c, w)
}

export function solid(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  top: string,
  left: string | null,
  right: string | null,
  rim?: string
) {
  const a = project(x, y, z + h)
  const b = project(x + w, y, z + h)
  const c = project(x + w, y + d, z + h)
  const e = project(x, y + d, z + h)
  const l = project(x, y + d, z)
  const m = project(x + w, y + d, z)
  const r = project(x + w, y, z)
  if (h) {
    if (left) face(ctx, [l, m, c, e], left)
    if (right) face(ctx, [m, r, b, c], right)
    if (rim) {
      strokeC(ctx, l, m, rim)
      strokeC(ctx, r, m, rim)
      strokeC(ctx, m, c, rim)
    }
  }
  face(ctx, [a, b, c, e], top)
  if (rim) {
    strokeC(ctx, a, b, rim)
    strokeC(ctx, b, c, rim)
    strokeC(ctx, c, e, rim)
    strokeC(ctx, e, a, rim)
  }
}

export const MAX_PIXEL_SPRITE_DIM = 128
export const MAX_PIXEL_SPRITE_AREA = 16_384

export function releaseCanvas(canvas?: HTMLCanvasElement) {
  if (!canvas) return
  canvas.width = 0
  canvas.height = 0
}

export type PixelSprite = ['pixels', string[], string[]]
const sprites = new WeakMap<PixelSprite, HTMLCanvasElement>()
export function paintSprite(ctx: CanvasRenderingContext2D, op: PixelSprite) {
  let sprite = sprites.get(op)
  if (!sprite) {
    const [, palette, rows] = op
    if (!rows.length || rows.length > MAX_PIXEL_SPRITE_DIM) return
    let width = 0
    for (let y = 0; y < rows.length; y++) {
      const len = rows[y].length
      if (len > width) width = len
    }
    if (!width || width > MAX_PIXEL_SPRITE_DIM || width * rows.length > MAX_PIXEL_SPRITE_AREA) return
    sprite = document.createElement('canvas')
    sprite.width = width
    sprite.height = rows.length
    const pixels = sprite.getContext('2d')
    if (!pixels) {
      releaseCanvas(sprite)
      return
    }
    for (let y = 0; y < rows.length; y++) {
      const row = rows[y]
      for (let x = 0; x < row.length; x++) {
        if (row[x] === '.') continue
        const color = palette[parseInt(row[x], 16)]
        if (!color) continue
        pixels.fillStyle = color
        pixels.fillRect(x, y, 1, 1)
      }
    }
    sprites.set(op, sprite)
  }
  ctx.drawImage(sprite, 0, 0)
}

function sidePanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  z: number,
  length: number,
  height: number,
  col: string,
  flip = false,
  border: string | null = GRAPHITE
) {
  const x2 = flip ? x : x + length
  const y2 = flip ? y + length : y
  const a = project(x, y, z)
  const b = project(x2, y2, z)
  const c = project(x2, y2, z + height)
  const d = project(x, y, z + height)
  face(ctx, [a, b, c, d], col)
  if (border) {
    strokeC(ctx, a, b, border)
    strokeC(ctx, b, c, border)
    strokeC(ctx, c, d, border)
    strokeC(ctx, d, a, border)
  }
}

const GLYPHS: Record<string, string> = {
  A: '25755',
  B: '65656',
  C: '34443',
  D: '65556',
  E: '74647',
  F: '74644',
  G: '34553',
  H: '55755',
  I: '72227',
  J: '11152',
  K: '55655',
  L: '44447',
  M: '57755',
  N: '57775',
  O: '25552',
  P: '65644',
  Q: '25573',
  R: '65655',
  S: '34216',
  T: '72222',
  U: '55557',
  V: '55552',
  W: '55775',
  X: '55255',
  Y: '55222',
  Z: '71247',
  '0': '75557',
  '1': '26227',
  '2': '71247',
  '3': '71217',
  '4': '55711',
  '5': '74617',
  '6': '34757',
  '7': '71122',
  '8': '75757',
  '9': '75716',
  '!': '22202',
  '-': '00700',
  '.': '00002',
  '?': '71202',
  '+': '02720'
}

function letters(
  ctx: CanvasRenderingContext2D,
  str: string,
  x: number,
  y: number,
  col: string,
  s = 1
) {
  let cursor = x
  for (const ch of str) {
    const rows = GLYPHS[ch] || '00000'
    for (let i = 0; i < 5; i++) {
      const bits = Number(rows[i])
      for (let j = 0; j < 3; j++) {
        if (bits & (4 >> j)) rect(ctx, cursor + j * s, y + i * s, s, s, col)
      }
    }
    cursor += 4 * s
  }
}

// Single-colour version for the 12 × 10 pixel signs in the campus.
const CAMPUS_MARK = [
  '011000000110',
  '011001100110',
  '011111111110',
  '001111111100',
  '111000000111',
  '110010010011',
  '110010010011',
  '111000000111',
  '001111111100',
  '000111111000'
]

function campusMark(ctx: CanvasRenderingContext2D, x: number, y: number, col: string) {
  for (let row = 0; row < CAMPUS_MARK.length; row++) {
    for (let i = 0; i < 12; i++) {
      if (CAMPUS_MARK[row][i] === '1') rect(ctx, x - 6 + i, y + row, 1, 1, col)
    }
  }
}

function cutPoly(ctx: CanvasRenderingContext2D, color: string, ...points: number[]) {
  const ys = points.filter((_, i) => i % 2 === 1)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  for (let y = minY; y < maxY; y++) {
    const xs: number[] = []
    for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
      const y1 = points[j + 1]
      const y2 = points[i + 1]
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(round(points[j] + ((points[i] - points[j]) * (y - y1)) / (y2 - y1)))
      }
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i < xs.length; i += 2) {
      rect(ctx, xs[i], y, xs[i + 1] - xs[i], 1, color)
    }
  }
}

export function drawSign(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  bg = DARK,
  fg = LIGHT,
  size = 8,
  border = INK
) {
  ctx.font = `bold ${size}px ui-monospace, Menlo, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const w = Math.ceil(ctx.measureText(text).width / 2) + 5
  box(ctx, x - w, y - size / 2 - 3, w * 2, size + 6, bg, border)
  ctx.fillStyle = fg
  const mirrored = ctx.getTransform().a < 0
  if (mirrored) ctx.scale(-1, 1)
  ctx.fillText(text, mirrored ? -round(x) : round(x), round(y) + 0.5)
  if (mirrored) ctx.scale(-1, 1)
}

// ─── Props, Plants, Cats, Monitors, Folders, Robots ───────────────────────

export function drawPlant(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s = 1,
  flowering = false
) {
  at(
    ctx,
    x,
    y,
    () => {
      const [deep, leaf, mid, hi] = FOLIAGE
      oval(ctx, 0, 0, 10, 2, '#21112d44')
      for (const [dx, dy] of [
        [-10, -25],
        [5, -32],
        [10, -21],
        [-12, -16],
        [1, -22],
        [7, -15]
      ] as const) {
        line(ctx, 0, -6, dx, dy, deep, 2)
        const v = dx < 0 ? -1 : 1
        for (let j = 0; j < 9; j++) {
          const n = [2, 4, 5, 6, 6, 6, 5, 4, 2][j]
          const l = dx - v * floor(j / 2) - floor(n / 2)
          rect(ctx, l, dy + j, n, 1, deep)
          if (j > 0 && j < 8) rect(ctx, l + 1, dy + j, n - 2, 1, j < 3 ? hi : mid)
          if (j > 2) rect(ctx, l + floor(n / 2), dy + j, 2, 1, leaf)
        }
      }
      if (flowering) {
        for (const [dx, dy] of [
          [-6, -25],
          [1, -30],
          [7, -21],
          [-8, -18]
        ] as const) {
          oval(ctx, dx, dy, 3, 2, '#ff7653')
          rect(ctx, dx - 1, dy - 1, 2, 2, '#ffe07d')
        }
      }
      bevel(ctx, -7, -10, 14, 11, INK)
      rect(ctx, -6, -9, 12, 7, TIMBER)
      rect(ctx, -5, -3, 10, 3, SHADE)
      rect(ctx, -4, -7, 6, 6, WOOD)
      rect(ctx, -4, -7, 2, 5, LIP)
      box(ctx, -8, -11, 16, 4, WOOD, INK, LIGHT)
    },
    s
  )
}

export function drawCat(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  t: number,
  pet = false
) {
  const blink = pet || t % 5 < 0.28
  at(ctx, x, y, () => {
    const fur = '#f79736'
    const shadow = '#ad4d2c'
    const glow = '#ffd17a'
    oval(ctx, 1, 0, 16, 2, '#57273556')
    const k = round(sin(t * 3) * 3)
    line(ctx, 9, -3, 14, 2, INK, 4)
    line(ctx, 14, 3, 17 + k, 5, INK, 4)
    line(ctx, 10, -3, 15, 3, fur, 2)
    line(ctx, 15, 4, 18 + k, 6, fur, 2)
    rect(ctx, 17 + k, 5, 3, 2, glow)
    oval(ctx, 3, -5, 10, 5, INK)
    oval(ctx, 3, -5, 9, 4, fur)
    rect(ctx, 1, -9, 2, 4, shadow)
    rect(ctx, 6, -8, 2, 3, shadow)
    for (const d of [-13, -4]) {
      rect(ctx, d, -16, 3, 7, INK)
      rect(ctx, d + 1, -15, 3, 6, shadow)
      rect(ctx, d + 1, -14, 1, 4, glow)
    }
    bevel(ctx, -14, -12, 15, 12, INK)
    bevel(ctx, -13, -11, 13, 10, fur)
    rect(ctx, -8, -11, 2, 3, shadow)
    rect(ctx, -11, -4, 10, 3, '#fff0bd')
    for (const d of [-11, -5]) rect(ctx, d, -7, 2, blink ? 1 : 3, INK)
    rect(ctx, -8, -5, 2, 1, shadow)
    rect(ctx, -10, -1, 4, 2, '#fff2c9')
    rect(ctx, -4, -1, 4, 2, '#fff2c9')
    if (pet) {
      const h = -21 - sin(t * 4) * 2
      for (let i = 0; i < 4; i++) rect(ctx, -9 + i, h + i, 7 - 2 * i, 1, '#e6384a')
      rect(ctx, -9, h - 1, 3, 1, '#e6384a')
      rect(ctx, -5, h - 1, 3, 1, '#e6384a')
    }
  })
}

export function drawFolder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  toneIndex: 0 | 1 | 2,
  glow = false,
  s = 1
) {
  if (glow) halo(ctx, x, y, 18 * s, '#ffda60bb')
  at(
    ctx,
    x,
    y,
    () => {
      const col = FOLDER_COLORS[toneIndex]
      box(ctx, -9, -7, 10, 5, col)
      box(ctx, -10, -5, 20, 12, col)
      rect(ctx, -8, -5, 16, 3, '#fffbdb')
      rect(ctx, -9, -3, 18, 8, col)
      rect(ctx, -9, 5, 18, 1, '#6c2f404f')
      rect(ctx, -3, -2, 6, 6, INK)
      letters(ctx, ['!', '?', '+'][toneIndex], -1, -2, LIGHT)
      if (glow) star(ctx, 8, -4, '#fff7ba', 3)
    },
    s
  )
}

// The seated person looks down-right (+u). The long edge of each desktop,
// the keys and the screen all run along v, perpendicular to that sight line.
function drawMonitorLight(ctx: CanvasRenderingContext2D, x: number, y: number, light: string, t: number) {
  dot(ctx, x - 4, y - 7, t % 2 < 1 ? light : '#629190')
}

function drawMonitor(
  ctx: CanvasRenderingContext2D, x: number, y: number, light: string, t: number | null, prop?: DeskProp
) {
  at(ctx, x, y, () => {
    // Anchor the foot on the tabletop. Keep the panel at eye level above it.
    oval(ctx, -1, 0, 8, 3, '#17243b55')
    solid(ctx, -2, -2, 0, 4, 4, 2, '#7894a8', '#43536a', '#334357', GRAPHITE)
    solid(ctx, -1, -1, 2, 2, 2, 10, '#a0bbc5', '#566b7b', '#303e56', GRAPHITE)
    ctx.translate(0, -2)
    halo(ctx, -10, -14, 16, light + '2d')
    solid(ctx, -1, -4, 7, 2, 8, 18, '#adc6d1', '#415b70', '#35455e', GRAPHITE)
    sidePanel(ctx, -1, 4, 8, 1, 16, light, false, null)
    sidePanel(ctx, 1, -3, 9, 6, 14, '#455975', true, null)
    for (let v = -3; v < 3; v++) {
      sidePanel(ctx, 1, v, 20, 0.5, 2, '#24354f', true, null)
    }
    sidePanel(ctx, 1, -1, 13, 2, 3, '#9db5c5', true, null)
    if (t !== null) drawMonitorLight(ctx, 0, 2, light, t)
    if (prop) drawDeskPropItem(ctx, 0, -25, prop)
  })
}

function drawDeskPropItem(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  prop: DeskProp
) {
  const v = prop.variant ?? 0
  switch (prop.kind) {
    case 'plant':
      drawPlant(ctx, x, y, v === 2 ? 0.72 : 0.52, v > 0)
      break
    case 'poster': {
      const color = [AQUA, BRASS, '#cf9bff', '#ffa497'][v % 4]
      sidePanel(ctx, -21, -7, 8, 10, 16, '#152036', true, LIGHT)
      sidePanel(ctx, -21, -6, 9, 8, 14, color, true, null)
      for (let n = 0; n < 6; n++) {
        sidePanel(ctx, -21, -5 + n, 10, 1, 3 + (n * 3 + v) % 7, '#23405e', true, null)
      }
      break
    }
    case 'figurine':
      box(ctx, x - 6, y - 11, 13, 12, ['#c33747', '#3571ad', '#24877e'][v % 3], INK, '#ff954c')
      rect(ctx, x - 4, y - 8, 8, 5, '#fff0a7')
      rect(ctx, x - 2, y - 6, 1, 2, INK)
      rect(ctx, x + 1, y - 6, 1, 2, INK)
      rect(ctx, x - 3, y - 2, 5, 1, LIGHT)
      rect(ctx, x - 4, y - 13, 2, 3, INK)
      rect(ctx, x + 3, y - 13, 2, 3, INK)
      break
    case 'mug':
      box(ctx, x - 5, y - 8, 10, 8, ['#3571ad', '#d96b45', '#3aa899', '#a66fd8'][v % 4], INK, LIGHT)
      rect(ctx, x + 5, y - 6, 2, 4, LIGHT)
      rect(ctx, x - 3, y - 11, 1, 2, '#d6f5ff88')
      rect(ctx, x + 1, y - 12, 1, 2, '#d6f5ff88')
      break
    case 'lamp':
      rect(ctx, x - 4, y - 2, 8, 2, DARK)
      rect(ctx, x - 1, y - 12, 2, 10, ALUMINUM)
      box(ctx, x - 6, y - 16, 12, 5, v % 2 ? '#ffd18a' : '#84f2d1', INK, LIGHT)
      halo(ctx, x, y - 13, 14, v % 2 ? '#ffd18a44' : '#84f2d144')
      break
    case 'trophy':
      box(ctx, x - 5, y - 3, 10, 3, SHADE, INK)
      rect(ctx, x - 1, y - 8, 2, 5, BRASS)
      box(ctx, x - 5, y - 14, 10, 7, BRASS, INK, LIGHT)
      star(ctx, x, y - 16, '#fff3a8', 2)
      break
    case 'catbed':
      oval(ctx, x, y, 13, 5, '#46385c')
      oval(ctx, x, y - 1, 10, 3, '#c89268')
      break
    default:
      for (let i = 0; i < 3; i++) {
        box(ctx, x - 8 + (i % 2) * 2, y - 4 - i * 4, 15, 5, [MOSS, '#be4a35', JADE][i])
        rect(ctx, x - 5, y - 2 - i * 4, 9, 1, LIGHT)
      }
      break
  }
}

// Kept separate from the chassis so the provider's colour always stays visible.
const replyLetter: PixelSprite = ['pixels', [GRAPHITE, '#af572c', '#ffca79', '#ffe587', '#fffde5'], [
  '.0000000000000.',
  '044444444444440',
  '031444444444130',
  '033114444411330',
  '033331141133330',
  '033321101123330',
  '032211333112230',
  '021133333331120',
  '012222222222210',
  '.0000000000000.'
]]
const replyQuestion: PixelSprite = ['pixels', [GRAPHITE, '#af572c', '#ffb64e', '#ffe587', '#fffbd4', '#4f3041'], [
  '...000000000...',
  '..04444444440..',
  '.0433355533320.',
  '043335535533320',
  '043333335533320',
  '043333355333320',
  '043333353333320',
  '023333333333320',
  '.0233335333320.',
  '..02222222220..',
  '...023300000...',
  '...0230........',
  '...030.........',
  '...00..........'
]]
const replyWarning: PixelSprite = ['pixels', [GRAPHITE, '#b93150', '#ff6559', '#ffab80', '#fff7ca'], [
  '......000......',
  '.....03430.....',
  '.....03220.....',
  '....0324220....',
  '...032444220...',
  '...032444220...',
  '..03222422220..',
  '.0322224222220.',
  '.0322222222220.',
  '032222242222220',
  '032222242222220',
  '012222222222210',
  '.0111111111110.',
  '..00000000000..'
]]

export const ROBOT_NOTICE = { x: 5, y: -29 }
export function drawRobotNotice(
  ctx: CanvasRenderingContext2D, x: number, y: number, state: 'waiting' | 'unread' | 'error', t: number
) {
  const sprite = state === 'waiting' ? replyQuestion : state === 'unread' ? replyLetter : replyWarning
  const glow = state === 'error' ? '#ff7368' : '#ffd76c'
  at(ctx, x + ROBOT_NOTICE.x, y + ROBOT_NOTICE.y + round(sin(t * 2.6)), () => {
    if (ctx.getTransform().a < 0) ctx.scale(-1, 1)
    halo(ctx, 0, 0, 12, glow + '65')
    at(ctx, -7, -Math.floor(sprite[2].length / 2), () => paintSprite(ctx, sprite))
    if (state === 'unread') star(ctx, 7, -5, LIGHT, 1 + Number(sin(t * 4) > .4))
  })
}

export function drawRobot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  col: string,
  t: number,
  scale = 1,
  turn = 0
) {
  at(
    ctx,
    x,
    y,
    () => {
      oval(ctx, 0, 0, 10, 2, '#120d2550')
      ctx.translate(0, round(sin(4 * t)))
      halo(ctx, 0, -10, 18, col + '64')
      rect(ctx, 0, -23, 1, 5, INK)
      box(ctx, -2, -25, 5, 5, col, INK, LIGHT)
      for (const d of [-1, 1]) {
        box(ctx, d * 4 - 3, -4, 6, 5, DARK)
        box(ctx, d * 9 - 2, -10 + round(d * sin(t * 8)), 5, 7, col, INK, LIGHT)
        box(ctx, d * 10 - 2, -17, 5, 8, col, DARK)
      }
      box(ctx, -7, -11, 15, 10, col, DARK, LIGHT)
      rect(ctx, -4, -6, 9, 3, '#fffadd')
      bevel(ctx, -11, -21, 23, 14, DARK)
      bevel(ctx, -10, -20, 21, 12, col)
      rect(ctx, -7, -20, 16, 2, '#fffef6bd')
      bevel(ctx, -8 + turn, -17, 17, 8, '#132138')
      for (const d of [-4, 4]) rect(ctx, d - 1 + turn, -15, 2, t % 3 < 0.15 ? 1 : 4, '#bdfffc')
      dot(ctx, -6 + turn, -16, LIGHT)
    },
    scale
  )
}

export function drawPacket(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  u: number,
  v: number,
  t: number,
  color: string
) {
  line(ctx, x, y, u, v, color + '85')
  const p = ((t % 1) + 1) % 1
  const dx = x + (u - x) * p
  const dy = y + (v - y) * p
  rect(ctx, dx - 1, dy - 1, 3, 3, color)
  dot(ctx, dx, dy, LIGHT)
}

export function drawKnock(ctx: CanvasRenderingContext2D, x: number, y: number, t: number) {
  if (t % 3 < 1.15) {
    for (let d = -1; d <= 1; d++) {
      line(ctx, x + 5, y + d * 3, x + 9, y + d * 6, '#ffed81', 2)
    }
  }
}

export function drawCelebration(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  elapsed: number,
  kind: 'approve' | 'revise'
) {
  if (kind === 'approve') {
    for (let i = 0; i < 29; i++) {
      const a = (elapsed * 1.3 + i / 29) % 1
      const xx = x + sin(i * 15) * a * 64
      const yy = y - a * (145 + (i % 5) * 16) + 205 * a * a
      oval(ctx, xx, yy, 3, 4, '#9f4e20')
      oval(ctx, xx, yy - 1, 3, 3, BRASS)
      rect(ctx, xx - 1, yy - 3, 2, 4, '#fff592')
      if (i % 6 === 0) star(ctx, xx + 4, yy - 4, LIGHT)
    }
    return
  }

  // Revision and SOUL learning are separate actions.
  const p = easeSmooth(elapsed / 0.55)
  const floatY = y - 16 - p * 18 + sin(elapsed * 5) * 2
  halo(ctx, x, floatY, 28, '#ffd18a55')
  // Amber sticky note card
  box(ctx, x - 11, floatY - 10, 22, 20, '#ffd18a', INK, '#fff5cc')
  rect(ctx, x - 8, floatY - 5, 14, 2, '#9a6430')
  rect(ctx, x - 8, floatY - 1, 11, 2, '#9a6430')
  rect(ctx, x - 8, floatY + 3, 9, 2, '#5c84b8')
  // Crisp blue pencil sketching at top-right corner
  const penShift = round(sin(elapsed * 12) * 2)
  line(ctx, x + 6 + penShift, floatY - 4, x + 16 + penShift, floatY - 14, INK, 4)
  line(ctx, x + 7 + penShift, floatY - 5, x + 15 + penShift, floatY - 13, '#5cb8ff', 2)
  dot(ctx, x + 6 + penShift, floatY - 4, '#edf4ff')
  drawSign(ctx, x, floatY + 20, tr('people.edit'), GRAPHITE, AQUA, 7, '#4f8ea0')
  for (let i = 0; i < 6; i++) {
    const a = (elapsed * 0.9 + i / 6) % 1
    star(ctx, x + sin(i * 4.1) * (18 + a * 26), floatY - 6 - a * 28, i % 2 ? AQUA : '#ffd18a', 2)
  }
}

// ─── Paper-Doll Avatar Sprite Renderer (100% AvatarSpec-Driven) ────────────

export type PersonPose = 'idle' | 'type' | 'think' | 'walk' | 'run' | 'sit' | 'raise' | 'revise'
export type LifeExpression = 'smile' | 'shy' | 'surprised' | 'sad' | 'neutral' | 'annoyed'
export type PersonEyes = '' | 'blink' | 'smile' | 'stars' | 'focus' | LifeExpression
export interface Greeting {
  pose?: 'wave' | 'nod' | 'cover'
  expression: PersonEyes
}

export const GREETING_SECONDS = 1.2

// One foot through landing, push-off, flight and recovery. The other is half a cycle ahead.
// Each frame is [knee x, knee y, boot x, lift, opposite arm swing].
const RUN_CYCLE = [
  [5, -5, 9, 0, 1], [4, -5, 1, 0, 0], [-2, -5, -7, 0, -0.7], [-6, -6, -12, 3, -1],
  [-4, -5, -12, 7, -1], [1, -5, -6, 5, 0], [6, -8, 2, 3, 0.7], [7, -7, 9, 1, 1]
] as const

const spriteCache = new Map<string, { image: HTMLCanvasElement; dx: number; dy: number }>()
type Foreground = Array<(target?: CanvasRenderingContext2D) => void>
type DollSprite = { dx: number; dy: number } & (
  { image: HTMLCanvasElement } | { paint: (ctx: CanvasRenderingContext2D, foreground?: Foreground) => void }
)

function placeDoll(ctx: CanvasRenderingContext2D, sprite: DollSprite, x: number, y: number, scale: number, foreground?: Foreground) {
  if ('image' in sprite) {
    ctx.drawImage(sprite.image, round(x + (sprite.dx - 20) * scale), round(y + (sprite.dy - 42) * scale),
      round(40 * scale), round(44 * scale))
    return
  }
  ctx.save()
  ctx.translate(round(x + sprite.dx * scale), round(y + sprite.dy * scale))
  ctx.scale(scale, scale)
  sprite.paint(ctx, foreground)
  ctx.restore()
}

function normalizeAvatar(avatar?: AvatarSpec | null, isBoss = false): AvatarSpec {
  return avatar ?? (isBoss ? DEFAULT_BOSS_AVATAR : DEFAULT_EMPLOYEE_AVATAR)
}

// Chair and occupant share the sprite's pixel grid. The near armrest and the
// backs of the foreground chairs overlap the sitter, the far ones sit behind.
function meetingChair(ctx: CanvasRenderingContext2D, view: MeetingFacing['view'], near: boolean) {
  const profile = view === 'side'
  const rear = view === 'back' || view === 'backSide'
  const slant = view === 'backSide' || view === 'frontSide'
  const left = profile ? -14 : slant ? -16 : -14
  const right = profile ? 8 : slant ? 9 : 14
  const width = right - left
  if (!near) {
    oval(ctx, 0, -1, 16, 2, '#0d122670')
    for (const x of [left + 1, right - 4]) {
      box(ctx, x, -7, 4, 8, '#723d36')
      rect(ctx, x + 1, -2, 2, 2, '#d89956')
    }
    bevel(ctx, left, -9, width, 6, '#271d32')
    rect(ctx, left + 1, -8, width - 2, 3, '#9d5157')
    rect(ctx, left + 2, -8, width - 4, 1, '#eea26d')
  }
  if (profile) {
    if (!near) {
      line(ctx, -16, -24, -13, -9, '#241c32', 6)
      line(ctx, -15, -23, -12, -9, '#87434e', 4)
      line(ctx, -15, -23, -12, -9, '#d48a64')
    } else {
      box(ctx, -11, -10, 17, 5, '#774047', '#271d32', '#ce8557')
      rect(ctx, -10, -7, 2, 1, LIP)
    }
    return
  }
  if (near === rear) {
    // The curved top rail recedes towards the far shoulder on diagonal seats.
    const top = rear ? -15 : -26
    for (let col = 0; col < width; col++) {
      const x = left + col
      const edge = Math.min(col, width - 1 - col)
      const curve = edge < 2 ? 4 - edge * 2 : edge < 5 ? 1 : 0
      const tilt = slant ? floor((rear ? col : width - col) / 7) : 0
      const y = top + curve + tilt
      const base = rear && slant ? -5 + tilt : -2
      rect(ctx, x, y, 1, base - y, '#251b31')
      if (!edge) continue
      rect(ctx, x, y + 1, 1, base - y - 2, edge < 3 ? '#8f5051' : '#4a2737')
      rect(ctx, x, y + 1, 1, 1, '#db925e')
      if (edge >= 3) {
        rect(ctx, x, y + 3, 1, base - y - 5, '#663449')
        rect(ctx, x, y + 3, 1, 2, '#9a4e55')
        if (edge > 4) rect(ctx, x, y + 5, 1, 2, '#834153')
        if (edge === 5) dot(ctx, x, y + 6, '#c47b57')
      }
      if (edge === 2) rect(ctx, x, y + 1, 1, 3, LIP)
    }
    if (rear) {
      const x = slant ? -3 : 0
      const y = slant ? -8 : -9
      rect(ctx, x - 1, y - 1, 3, 3, '#472239')
      rect(ctx, x - 1, y, 3, 1, '#efa356')
      rect(ctx, x, y - 1, 1, 3, '#f9cf86')
    }
  }
  if (!near) return
  for (const x of [left - 1, right - 3]) {
    if (slant && x > 0) continue
    box(ctx, x, -11, 5, 8, '#763e42', '#291e30', '#efad6c')
    rect(ctx, x + 1, -9, 3, 1, '#c8794e')
  }
}

// Keep the mouth rhythm independent of gestures and walking. Only two
// silhouettes are cached, regardless of how long a person speaks.
function mouthOpen(activity: PersonActivity | undefined, t: number) {
  return (activity === 'speaking' || activity === 'whisper') && sin(t * 17) + .4 * sin(t * 6) > .08
}

export function drawEye(ctx: CanvasRenderingContext2D, ex: number, y: number, d: number, eyes: PersonEyes, shade: string) {
  if (eyes === 'stars') {
    rect(ctx, ex - 2, y - 2, 5, 5, INK)
    star(ctx, ex, y, '#ffda23', 3)
  } else if (eyes === 'shy') {
    rect(ctx, ex - 2, y, 4, 1, INK)
    dot(ctx, ex + d * 2, y - 1, INK)
    rect(ctx, ex - 2, y + 3, 5, 2, '#fc8179')
    for (const k of [-1, 1]) dot(ctx, ex + k, y + 3, '#ffe2bd')
  } else if (eyes === 'surprised') {
    rect(ctx, ex - 2, y - 2, 5, 5, LIGHT)
    rect(ctx, ex - 1, y - 1, 3, 3, INK)
    dot(ctx, ex, y - 1, '#ffffff')
  } else if (eyes === 'blink' || eyes === 'smile') {
    rect(ctx, ex - 2, y, 4, 1, INK)
    if (eyes === 'smile') rect(ctx, ex - 1, y - 1, 2, 1, INK)
  } else {
    rect(ctx, ex - 1, y - 2, 3, 4, '#311d35')
    rect(ctx, ex - 1, y + 1, 2, 1, shade)
    dot(ctx, ex - 1, y - 2, '#fff8dc')
    if (eyes === 'focus') line(ctx, ex - 2 * d, y - 3, ex + 2 * d, y - 4, INK)
    if (eyes === 'annoyed') line(ctx, ex - 2 * d, y - 1, ex + 2 * d, y - 3, INK, 2)
    if (eyes === 'sad') {
      line(ctx, ex - 2 * d, y - 3, ex + 2 * d, y - 1, INK)
      rect(ctx, ex, y + 1, 2, 1, '#99d6fa')
    }
  }
}

function buildDollSprite(
  spec: AvatarSpec,
  pose: PersonPose | 'desk' | 'keyboard',
  eyes: PersonEyes,
  frame: number,
  t: number,
  dir: number,
  isBoss = false,
  gesture?: MeetingBody['pose'],
  view?: MeetingFacing['view'] | 'sofa',
  activity?: PersonActivity,
  talking = false,
  action: PersonPose = pose === 'desk' ? 'idle' : pose === 'keyboard' ? 'type' : pose,
  nativeOnly = false
): DollSprite {
  const art = bodyArt(spec, nativeOnly)
  const custom = bodyFrame(art, action, t, gesture, activity)
  const moving = pose === 'walk' || pose === 'run'
  const dx = (custom?.x ?? 0) * (moving && dir < 0 ? -1 : 1)
  const dy = custom?.y ?? 0
  const rear = view === 'back' || view === 'backSide' || view === 'sofa'
  const sideView = pose === 'desk' || pose === 'keyboard' || view === 'side' || view === 'backSide' || view === 'sofa'
  // Clock-driven layers and hit areas need the live canvas transform. A
  // rasterized frame can only be shared by characters without these layers.
  if (art && sceneBody(art)) {
    // Accessories can sit over a cached doll or the robot's live grippers.
    const base = art.base === 'original' ? buildDollSprite(spec, pose, eyes, frame, t, dir,
      isBoss, gesture, view, activity, talking, action, true) : undefined
    const original = base && 'image' in base ? base.image : base?.paint
    return {
      dx, dy, paint: (ctx, foreground) => paintBody(ctx, art, rear, moving && view !== 'front' && view !== 'back',
        sideView, dir, eyes, custom, t, foreground, original)
    }
  }
  const key = [
    art && spriteId(art),
    spec.form,
    spec.skin,
    spec.hair.style,
    spec.hair.color,
    spec.outfit.style,
    spec.outfit.color,
    spec.accessory ?? 'none',
    spec.hat ?? 'none',
    pose,
    eyes,
    art ? custom && spriteId(custom) : frame,
    dir,
    gesture,
    view,
    activity,
    talking,
    isBoss ? 'B' : 'E'
  ].join('.')
  const cached = spriteCache.get(key)
  if (cached) {
    spriteCache.delete(key)
    spriteCache.set(key, cached)
    return cached
  }

  const tile = makeOffscreen(40, 44, (ctx) => {
    ctx.translate(20, 42)
    if (art) {
      paintBody(ctx, art, rear, moving, sideView, dir, eyes, custom, t)
      return
    }
    const [hd, hm, hc, hl] = (PALETTE_RAMPS[spec.hair.color] ?? PALETTE_RAMPS.teal).hair
    const outfitRamp = PALETTE_RAMPS[spec.outfit.color] ?? PALETTE_RAMPS.teal
    const tone = SKIN_TONES[spec.skin % SKIN_TONES.length] ?? SKIN_TONES[0]
    const coat = outfitRamp.coat
    const accent = isBoss ? '#f0a83a' : outfitRamp.accent
    const atScreen = pose === 'desk' || pose === 'keyboard'
    const walkingBoss = isBoss && pose === 'walk'
    const running = pose === 'run'
    const sideOn = view === 'side'
    const angled = view === 'frontSide' || view === 'backSide' || view === 'sofa'
    const seated = view && pose === 'sit'
    const profile = atScreen || walkingBoss || running || sideOn

    if (seated && view !== 'sofa') meetingChair(ctx, view, false)
    const stride = pose === 'walk' ? [0, 1, 0, -1][frame] : 0
    const bob = running ? 1 : pose === 'walk' ? 0 : frame
    if ((walkingBoss || running) && dir < 0) ctx.scale(-1, 1)
    // Boots & trousers
    for (const side of [-1, 1]) {
      const step = side * stride
      if (seated) {
        // Bent thighs project forward from the seat, the shins drop at the knee.
        if (rear) break
        const knee = sideOn ? (side < 0 ? 11 : 8) : side * 5 + (angled ? 4 : 0)
        const hip = sideOn ? -4 : side * 4
        line(ctx, hip - 3, -9, knee - 3, -8, INK, 7)
        line(ctx, hip - 2, -8, knee - 2, -7, '#475070', 5)
        box(ctx, knee - 3, -7, 7, 7, DARK, INK, '#616381')
        box(ctx, knee - 3, -3, 8, 4, '#352537', INK, '#94533d')
        continue
      }
      if (running) {
        const [kx, ky, foot, lift] = RUN_CYCLE[(frame + (side < 0 ? 4 : 0)) % RUN_CYCLE.length]
        const shade = side < 0 ? INK : DARK
        line(ctx, -4, -10, kx - 2, ky - 2, shade, 5)
        line(ctx, kx - 2, ky - 2, foot - 2, -4 - lift, shade, 5)
        box(ctx, foot - 3, -3 - lift, 8, 4, hd)
        rect(ctx, foot - 2, -1 - lift, 6, 1, side < 0 ? TIMBER : LIP)
        continue
      }
      if (walkingBoss) {
        // In profile the feet pass under the body, then land on opposite sides.
        const ankle = step * 6
        const lift = (side < 0 ? frame === 0 : frame === 2) ? 3 : 0
        line(ctx, -3, -9, ankle - 3, -5 - lift, DARK, 5)
        box(ctx, ankle - 3, -3 - lift, 8, 4, hd)
        rect(ctx, ankle - 2, -2 - lift, 5, 1, TIMBER)
        continue
      }
      const spread = pose !== 'walk' ? 4 : stride ? 5 : 3
      const foot = side * spread - 3 - (step < 0 ? dir : 0)
      const lift = step < 0 ? 3 : 0
      const h = pose === 'sit' ? 5 : 8
      box(ctx, foot, -h, 6, h - lift, DARK)
      rect(ctx, foot + 1, -h, 2, h - 2 - lift, '#515372')
      box(ctx, foot - 1, -3 - lift, 8, 4, hd)
      rect(ctx, foot, -2 - lift, 4, 1, TIMBER)
    }

    // Torso / outfit
    bevel(ctx, -9, -17, 18, 13, INK)
    bevel(ctx, -8, -17, 16, 11, coat)
    rect(ctx, -7, -9, 14, 2, '#21142c44')
    rect(ctx, -8, -15, 2, 6, '#ffffff44')
    rect(ctx, 5, -15, 2, 8, '#17082e55')

    if (rear) {
      rect(ctx, -6, -15, 12, 1, '#ffffff44')
      rect(ctx, -1, -14, 1, 6, '#201c3433')
      if (spec.outfit.style === 'hoodie') {
        bevel(ctx, -7, -18, 14, 7, INK)
        bevel(ctx, -6, -17, 12, 5, accent)
      } else if (spec.outfit.style === 'overall') {
        for (const d of [-1, 1]) line(ctx, d * 5 - 1, -16, -d * 3 - 1, -9, '#2b4768', 2)
      }
    } else if (spec.outfit.style === 'overall') {
      rect(ctx, -6, -15, 12, 9, '#2b4768')
      rect(ctx, -5, -17, 2, 4, '#2b4768')
      rect(ctx, 3, -17, 2, 4, '#2b4768')
      dot(ctx, -4, -13, BRASS)
      dot(ctx, 4, -13, BRASS)
    } else if (spec.outfit.style === 'hoodie') {
      rect(ctx, -5, -17, 10, 3, accent)
      rect(ctx, -2, -14, 1, 5, LIGHT)
      rect(ctx, 2, -14, 1, 5, LIGHT)
    } else if (spec.outfit.style === 'tee') {
      rect(ctx, -4 + dir, -16, 8, 2, LIGHT)
      rect(ctx, -3 + dir, -12, 6, 3, accent)
    } else {
      for (let k = 0; k < 5; k++) rect(ctx, -4 + k + dir, -16 + k, 9 - k * 2, 1, LIGHT)
      rect(ctx, dir, -12, 1, 5, hd)
      rect(ctx, dir, -11, 1, 1, accent)
      dot(ctx, dir, -8, accent)
    }

    if (spec.accessory === 'scarf') {
      rect(ctx, -8, -17, 16, 3, '#e8685c')
      if (!rear) rect(ctx, 3, -15, 3, 7, '#e8685c')
      rect(ctx, -6, -16, 12, 1, '#ffd4b8')
    }
    if (!rear && spec.accessory === 'badge') {
      rect(ctx, 3, -13, 3, 4, LIGHT)
      rect(ctx, 4, -12, 1, 2, '#3da7ff')
    }
    if (isBoss) {
      rect(ctx, -7, -8, 14, 1, '#171733')
      rect(ctx, -1, -9, 3, 2, BRASS)
      rect(ctx, 3, -12, 3, 1, BRASS)
    }

    if (atScreen || sideOn) {
      // Near shoulder and folded fabric on the back of the turned torso.
      bevel(ctx, -10, -15, 7, 10, INK)
      bevel(ctx, -9, -14, 6, 8, coat)
      rect(ctx, -9, -13, 2, 4, '#ffffff33')
      if (spec.outfit.style === 'hoodie') bevel(ctx, -11, -17, 8, 6, accent)
    }

    // Arms & hands
    const drawHand = (hx: number, hy: number) => {
      bevel(ctx, hx - 3, hy - 3, 7, 7, INK)
      bevel(ctx, hx - 2, hy - 2, 5, 5, tone.shadow)
      rect(ctx, hx - 2, hy - 2, 4, 3, tone.base)
    }
    const handsFree = !gesture || gesture === 'sit' || gesture === 'stand' || gesture === 'write'
    const writing = activity === 'writing' && handsFree && !atScreen
    const whisper = activity === 'whisper' && handsFree && !atScreen
    const movingBoth = gesture === 'cover' || gesture === 'clap' || gesture === 'rest'
    const movingOne = gesture === 'raise' || gesture === 'wave' || gesture === 'point' || (handsFree && activity === 'request')
    const side = sideOn || angled ? 1 : dir || 1
    for (const d of [-1, 1]) {
      // The seated employee's forearms are drawn over the desktop and keys.
      if (atScreen || movingBoth || writing) break
      if (whisper && d === side) continue
      if (movingOne && d === side) continue
      if (seated) {
        if (sideOn && d === 1) continue
        const elbow = sideOn ? -5 : d * 10
        const hand = sideOn ? 8 : rear ? d * 12 + (angled ? 3 : 0) : d * 8 + (angled ? 3 : 0)
        const height = sideOn ? -12 : rear ? -14 : -10
        line(ctx, elbow - 3, -16, elbow - 3, -12, INK, 6)
        line(ctx, elbow - 3, -12, hand - 2, height - 2, INK, 6)
        line(ctx, elbow - 2, -15, elbow - 2, -11, coat, 4)
        line(ctx, elbow - 2, -11, hand - 1, height - 1, coat, 4)
        rect(ctx, elbow - 1, -13, 3, 1, '#ffffff44')
        if (!rear || (angled && d === 1)) drawHand(hand, height)
        continue
      }
      if (running) {
        const swing = -d * RUN_CYCLE[frame][4]
        const ex = round(swing * 10) - 3
        const ey = round(swing * 3) - 9
        const hx = round(swing * 12) + 3
        const hy = -7 - round(Math.max(0, swing) * 4)
        line(ctx, -4, -16, ex - 2, ey - 2, INK, 5)
        line(ctx, ex - 2, ey - 2, hx - 2, hy - 2, INK, 5)
        line(ctx, -3, -15, ex - 1, ey - 1, coat, 3)
        line(ctx, ex - 1, ey - 1, hx - 1, hy - 1, coat, 3)
        drawHand(hx, hy)
        continue
      }
      if (walkingBoss) {
        const hand = d === 1 ? -3 - stride * 7 : 9 + stride * 3
        line(ctx, d === 1 ? -7 : 4, -16, hand - 2, -10, INK, 5)
        line(ctx, d === 1 ? -6 : 5, -15, hand - 1, -9, coat, 3)
        drawHand(hand, -8)
        continue
      }
      const lift = (dir === d && pose === 'raise') || (pose === 'revise' && d === 1)
      const swing = d * stride
      const hx = lift ? d * 13 : d * (swing > 0 ? 5 : swing < 0 ? 12 : 10)
      const hy = lift ? -18 : pose === 'type' ? -9 - bob : swing > 0 ? -12 : -8
      line(ctx, d * 7 - 2, -15, hx - 2, hy - 2, INK, 5)
      line(ctx, d * 7 - 1, -14, hx - 1, hy - 1, coat, 3)
      drawHand(hx, hy)
    }

    // Head + hair + face + accessories + hat
    const headX = (angled ? 2 : 0) + (gesture === 'shake' ? (frame ? 2 : -2) : gesture === 'lean' ? side * 3 :
      whisper ? (dir || side) * 3 : activity === 'listening' ? dir : writing ? side : 0)
    const headY = gesture === 'nod' ? frame * 3 : gesture === 'lean' ? 2 : gesture === 'rest' ? 7 :
      activity === 'thinking' || writing ? 2 : whisper || (rear && talking) ? 1 : 0
    at(ctx, running ? 5 : pose === 'keyboard' ? 1 : headX, bob - 1 + headY, () => {
      if (spec.hair.style === 'long' || spec.hair.style === 'bob') {
        const long = spec.hair.style === 'long'
        const backH = long ? 23 : 16
        bevel(ctx, -13, -30, 26, backH, INK)
        rect(ctx, -12, -27, 24, backH - 4, hm)
        for (const side of [-1, 1]) {
          const x = side < 0 ? -12 : 9
          rect(ctx, x, -24, 3, backH - 7, hc)
          rect(ctx, x + 1, -24, 1, long ? 10 : 6, hl)
          if (long) rect(ctx, x, -9, 2, 3, hd)
        }
      }
      if (spec.hair.style === 'bun') {
        const bunX = profile ? -13 : 3
        bevel(ctx, bunX, -40, 10, 10, INK)
        bevel(ctx, bunX + 1, -39, 8, 8, hc)
        rect(ctx, bunX + 2, -39, 5, 2, hl)
        rect(ctx, bunX + 1, -34, 9, 2, BRASS)
      }

      // Main hair silhouette
      const crownHeight = spec.hair.style === 'buzz' ? 8 : 12
      for (const [yy, x, w, h] of [
        [-36, -5, 11, 2],
        [-35, -8, 16, 2],
        [-33, -10, 20, 3],
        [-31, -11, 22, crownHeight],
        [-29, -12, 24, 8],
        [-21, -9, 18, 4]
      ] as const) {
        rect(ctx, x, yy, w, h, INK)
      }
      bevel(ctx, -11, -31, 22, 12, hd)
      bevel(ctx, -9, -34, 18, 10, hm)
      rect(ctx, -5, -35, 10, 3, hc)
      rect(ctx, -8, -33, 16, 6, hc)
      rect(ctx, -10, -31, 4, 6, hc)

      if (spec.hair.style === 'spiky') {
        // Stagger the tufts above the usual fringe so the silhouette reads at dock size.
        for (const [x, top] of [[-12, -37], [-6, -40], [1, -41], [8, -38]]) {
          rect(ctx, x, top, 4, 7, INK)
          rect(ctx, x + 1, top + 1, 2, 6, hc)
          rect(ctx, x + 1, top + 2, 1, 3, hl)
          rect(ctx, x + (x < 0 ? 2 : -2), top + 4, 4, 3, hc)
        }
      } else if (spec.hair.style !== 'bun' && spec.hair.style !== 'buzz') {
        rect(ctx, -5, -37, 5, 3, INK)
        rect(ctx, -6, -38, 2, 3, INK)
        rect(ctx, -4, -36, 3, 2, hc)
      }
      rect(ctx, -8, -32, 3, 2, hl)
      rect(ctx, -6, -33, 6, 2, hl)
      rect(ctx, 2, -33, 3, 1, hl)
      rect(ctx, -10, -29, 2, 3, hl)

      if (rear) {
        const long = spec.hair.style === 'long'
        const buzz = spec.hair.style === 'buzz'
        const bottom = long ? -7 : spec.hair.style === 'bob' ? -12 : buzz ? -19 : -15
        const nape = angled ? -2 : 0
        bevel(ctx, nape - 6, -22, 12, 8, INK)
        rect(ctx, nape - 5, -20, 10, 5, tone.shadow)
        if (angled) {
          // A sliver of cheek, the near ear and the temple of the glasses.
          bevel(ctx, 4, -28, 10, 13, INK)
          bevel(ctx, 5, -27, 8, 11, tone.shadow)
          rect(ctx, 10, -25, 3, 7, tone.base)
          rect(ctx, 12, -20, 1, 2, tone.blush)
          if (spec.accessory === 'glasses') rect(ctx, 7, -24, 7, 2, DARK)
        }
        bevel(ctx, nape - 12, -30, 24, bottom + 29, INK)
        bevel(ctx, nape - 11, -30, 22, bottom + 27, hd)
        bevel(ctx, nape - 10, -32, 20, bottom + 28, hm)
        bevel(ctx, nape - 8, bottom - 6, 16, 7, INK)
        rect(ctx, nape - 7, bottom - 7, 14, 6, hd)
        rect(ctx, nape - 7, bottom - 8, 14, 4, hm)
        for (const [x, w, length] of [[-9, 4, 6], [-5, 5, 4], [0, 4, 7], [4, 3, 5], [7, 3, 3]]) {
          rect(ctx, nape + x, -30, w, buzz ? 2 : length, hc)
          if (!buzz) rect(ctx, nape + x, -27, 1, bottom + 25 - (length % 3), hc)
          rect(ctx, nape + x + 1, -30, 2, 1, hl)
          if (long || spec.hair.style === 'bob') rect(ctx, nape + x, bottom - 8, 1, 5, hd)
          if (x > -9 && x < 7) rect(ctx, nape + x, bottom - 5, w - 1, 2 + length % 3, hm)
        }
        if (spec.hair.style === 'bun') {
          bevel(ctx, nape - 6, -35, 12, 10, hd)
          bevel(ctx, nape - 5, -34, 10, 7, hc)
          rect(ctx, nape - 5, -28, 10, 2, BRASS)
        }
        if (angled && !long) {
          bevel(ctx, 6, -23, 6, 7, INK)
          rect(ctx, 7, -22, 4, 4, tone.base)
          rect(ctx, 8, -21, 2, 2, tone.blush)
        }
      } else if (profile) {
        // Profile: nape and near ear on the left, one eye and the nose on the right.
        const short = spec.hair.style === 'buzz'
        bevel(ctx, -12, -29, 17, short ? 12 : 15, INK)
        bevel(ctx, -11, -28, 16, short ? 10 : 13, hm)
        rect(ctx, -11, -26, 3, short ? 5 : 8, hc)
        rect(ctx, -8, -19, 7, 3, hd)
        bevel(ctx, -3, -27, 16, 14, INK)
        bevel(ctx, -2, -26, 14, 12, tone.shadow)
        bevel(ctx, 0, -26, 12, 11, tone.base)
        rect(ctx, 11, -21, 3, 3, INK)
        rect(ctx, 11, -21, 2, 2, tone.light)
        rect(ctx, 11, -24, 1, 3, tone.light)
        rect(ctx, 5, -18, 4, 2, tone.blush)
        if (running || talking) {
          bevel(ctx, 8, -17, 5, 4, INK)
          rect(ctx, 9, -15, 3, 1, '#ff8585')
        } else rect(ctx, 10, -17, 3, 1, '#964046')
        bevel(ctx, -5, -22, 6, 6, INK)
        bevel(ctx, -4, -21, 5, 4, tone.base)
        rect(ctx, -3, -20, 2, 2, tone.blush)

        const fringe = short ? 2 : spec.hair.style === 'bob' ? 6 : 4
        for (let i = 0; i < 5; i++) {
          const h = fringe + (i === 0 ? 4 : (i % 2))
          rect(ctx, -2 + 3 * i, -30, 3, h + 1, hd)
          rect(ctx, -2 + 3 * i, -30, 3, h, hm)
        }
        rect(ctx, 2, -28, 2, 3, hc)
        if (eyes === 'blink' || eyes === 'smile') {
          rect(ctx, 7, -20, 4, 1, INK)
          if (eyes === 'smile') rect(ctx, 8, -21, 2, 1, INK)
        } else if (running) {
          line(ctx, 6, -23, 9, -25, INK)
          rect(ctx, 6, -23, 5, 5, '#fff8dc')
          rect(ctx, 9, -22, 2, 3, INK)
        } else {
          rect(ctx, 7, -22, 4, 4, tone.light)
          rect(ctx, 8, -22, 3, 4, '#301e3b')
          dot(ctx, 9, -22, '#edffff')
          if (eyes === 'focus') line(ctx, 6, -24, 10, -23, INK)
        }
        if (spec.accessory === 'glasses') {
          const rim = isBoss ? '#edab50' : DARK
          line(ctx, -1, -23, 5, -22, rim)
          rect(ctx, 5, -24, 9, 1, rim)
          rect(ctx, 5, -18, 9, 1, rim)
          for (const x of [5, 13]) rect(ctx, x, -23, 1, 5, rim)
          rect(ctx, 11, -23, 2, 2, '#b6f8fe')
        }
      } else at(ctx, angled ? 3 : dir * 2, 0, () => {
        bevel(ctx, -10, -27, 20, 13, INK)
        rect(ctx, -6, -15, 12, 2, INK)
        bevel(ctx, -9, -27, 18, 12, tone.shadow)
        rect(ctx, -6, -16, 12, 2, tone.shadow)
        bevel(ctx, -8, -27, 16, 11, tone.base)
        rect(ctx, -6, -17, 12, 2, tone.base)
        for (const d of [-1, 1]) {
          if (d !== dir) {
            bevel(ctx, d * 10 - 2, -23, 5, 6, INK)
            rect(ctx, d * 10 - 1, -22, 3, 4, tone.blush)
          }
          rect(ctx, d * 6 - 1, -19, 3, 2, tone.blush)
        }

        // Bangs by hair style
        const bangPatterns: Record<AvatarSpec['hair']['style'], number[]> = {
          fringe: [5, 4, 3, 2, 4, 3, 2, 1, 2],
          bun: [4, 3, 2, 1, 1, 1, 2, 3, 4],
          bob: [5, 4, 4, 3, 4, 4, 3, 4, 5],
          spiky: [3, 5, 2, 4, 1, 4, 2, 5, 3],
          long: [5, 4, 3, 2, 2, 2, 3, 4, 5],
          buzz: [2, 1, 1, 1, 1, 1, 1, 1, 2]
        }
        const bangs = bangPatterns[spec.hair.style]
        for (let i = 0; i < 9; i++) {
          const bh = bangs[i]
          rect(ctx, -9 + i * 2, -29, 2, bh + 2, hd)
          rect(ctx, -9 + i * 2, -30, 2, bh + 2, hm)
          if (i % 2 === 0) rect(ctx, -9 + i * 2, -30, 1, bh, hc)
        }

        // Eyes
        for (const d of [-1, 1]) {
          const ex = d * 4 + (angled ? (dir < 0 ? -1 : 1) : 0)
          drawEye(ctx, ex, -21, d, eyes, hd)
          if (spec.accessory === 'glasses' && eyes !== 'stars') {
            const frameColor = isBoss ? '#edab50' : DARK
            rect(ctx, ex - 3, -24, 7, 1, frameColor)
            rect(ctx, ex - 3, -19, 7, 1, frameColor)
            for (const k of [-3, 3]) rect(ctx, ex + k, -23, 1, 4, frameColor)
            dot(ctx, ex - 2, -23, '#fff')
          }
        }
        if (spec.accessory === 'glasses') rect(ctx, -1, -22, 3, 1, DARK)

        // Mouth
        if (talking) {
          bevel(ctx, -2, -18, 5, 4, '#602737')
          rect(ctx, -1, -16, 3, 1, '#f78f7f')
        } else {
          rect(ctx, -1, -18, 3, eyes === 'stars' ? 2 : 1, '#974449')
          if (eyes === 'stars') rect(ctx, -1, -18, 3, 1, '#fff')
          if (eyes === 'surprised') rect(ctx, -1, -18, 3, 3, '#863548')
          if (eyes === 'sad' || eyes === 'annoyed') {
            for (const side of [-2, 2]) dot(ctx, side, -17, '#974449')
          }
        }
      })

      // Headphones
      if (spec.accessory === 'phones' && profile) {
        line(ctx, 0, -36, -4, -24, DARK, 3)
        line(ctx, 1, -36, -3, -24, '#93afc4')
        bevel(ctx, -8, -26, 11, 12, DARK)
        bevel(ctx, -7, -25, 9, 10, '#188eaa')
        bevel(ctx, -6, -24, 6, 7, '#77f4ed')
        rect(ctx, -4, -22, 3, 4, '#188eaa')
      } else if (spec.accessory === 'phones') {
        rect(ctx, -7, -36, 14, 2, DARK)
        rect(ctx, -6, -36, 11, 1, '#7497ae')
        for (const d of [-1, 1]) {
          line(ctx, d * 7, -35, d * 11, -29, DARK, 2)
          rect(ctx, d * 11, -29, 2, 9, DARK)
          bevel(ctx, d * 11 - 3, -25, 7, 10, DARK)
          rect(ctx, d * 11 - 2, -24, 4, 7, '#188eaa')
          rect(ctx, d * 11 - 2, -24, 2, 5, '#77f4ed')
        }
      }

      // Hats
      if (spec.hat === 'cap') {
        box(ctx, -11, -36, 22, 6, '#2e4d7a', INK, '#6fa0d6')
        rect(ctx, -12, -31, 24, 2, '#1e3557')
        if (rear) {
          box(ctx, -6 + (angled ? -3 : 0), -34, 11, 4, '#18253f')
          rect(ctx, -5 + (angled ? -3 : 0), -32, 9, 1, '#84a8d4')
          if (angled) rect(ctx, 10, -32, 5, 2, '#4f7eb8')
        } else rect(ctx, 2, -32, running ? 13 : profile ? 16 : 11, 2, '#4f7eb8')
      } else if (spec.hat === 'beanie') {
        bevel(ctx, -11, -38, 22, 8, '#7a4468')
        rect(ctx, -11, -32, 22, 3, '#c9789e')
        oval(ctx, 0, -39, 3, 2, '#ffd4a3')
      } else if (spec.hat === 'crown') {
        rect(ctx, -8, -36, 16, 4, INK)
        rect(ctx, -7, -35, 14, 3, BRASS)
        rect(ctx, -7, -39, 3, 4, BRASS)
        rect(ctx, -1, -40, 3, 5, BRASS)
        rect(ctx, 5, -39, 3, 4, BRASS)
        dot(ctx, 0, -38, '#fff5b0')
      }

      if (isBoss && !spec.hat) {
        // The eight-pixel pin fits the unadorned human avatar.
        rect(ctx, -10, -35, 8, 4, JADE)
        rect(ctx, -9, -37, 1, 3, AQUA)
        rect(ctx, -4, -37, 1, 3, AQUA)
        rect(ctx, -7, -36, 2, 1, BRASS)
        rect(ctx, -9, -35, 6, 1, AQUA)
        rect(ctx, -9, -34, 6, 2, GRAPHITE)
        dot(ctx, -8, -33, LIP)
        dot(ctx, -5, -33, LIP)
        rect(ctx, -8, -32, 4, 1, AQUA)
      }
    })

    // Hands and sleeves can cross the face. Draw them in the same pixel grid as the head.
    if (writing) {
      // The notebook sits on the table side of the arms, above the chair rail.
      const page = rear || profile ? 10 : 2
      const top = rear ? -18 : -13
      box(ctx, page - 6, top, 13, 9, LIGHT, '#795641', LIP)
      for (const row of [3, 5]) rect(ctx, page - 4, top + row, 6, 1, '#7a97ac')
      const pen = page + frame * 2
      line(ctx, 4, -13, pen + 1, top + 2, INK, 5)
      line(ctx, 5, -12, pen + 2, top + 3, coat, 3)
      drawHand(pen + 3, top + 2)
      line(ctx, pen, top + 4, pen + 4, top - 3, '#92542b', 2)
      line(ctx, pen, top + 3, pen + 4, top - 4, BRASS)
      dot(ctx, pen, top + 5, INK)
      if (!rear) drawHand(page - 6, top + 4)
    } else if (whisper) {
      const hx = rear || profile ? 14 : 8
      line(ctx, side * 7 - 2, -12, side * hx - 2, -18, INK, 5)
      line(ctx, side * 7 - 1, -11, side * hx - 1, -17, coat, 3)
      drawHand(side * hx, -17 + bob)
    } else if (movingBoth || movingOne) {
      for (const d of [-1, 1]) {
        if (!movingBoth && d !== side) continue
        if (rear && movingBoth) {
          rect(ctx, d * 10 - 2, -15, 5, 6, coat)
          if (gesture === 'clap' && frame) rect(ctx, d * 13 - 1, -18, 3, 3, tone.base)
          continue
        }
        const [hx, hy] = gesture === 'clap' ? [sideOn ? 12 + d * (frame ? 1 : 4) : d * (frame ? 3 : 8), -12]
          : gesture === 'cover' && sideOn ? [10 + d * 2, -21 + bob]
          : gesture === 'cover' ? [d * 4 + dir * 2, -21 + bob]
          : gesture === 'rest' ? [d * 6, -7]
          : gesture === 'point' ? [d * 14, -14]
          : gesture === 'wave' ? [d * (frame ? 15 : 10), -24 + frame]
          : [d * 14, -24]
        line(ctx, d * 8 - 2, -15, hx - 2, hy - 2, INK, 5)
        line(ctx, d * 8 - 1, -14, hx - 1, hy - 1, coat, 3)
        drawHand(hx, hy)
        if (gesture === 'point') {
          rect(ctx, d === 1 ? hx + 2 : hx - 6, hy - 3, 5, 4, INK)
          rect(ctx, d === 1 ? hx + 1 : hx - 5, hy - 2, 5, 2, tone.base)
        }
      }
    }
    if (seated && view !== 'sofa') meetingChair(ctx, view, true)
  })

  if (spriteCache.size > 400) {
    const first = spriteCache.entries().next().value
    if (first) {
      spriteCache.delete(first[0])
      releaseCanvas(first[1].image)
    }
  }
  // Apply whole-body motion outside the tile so a rising sprite keeps its horns and wings.
  const sprite = { image: tile, dx, dy }
  spriteCache.set(key, sprite)
  return sprite
}

export function drawPerson(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  avatar: AvatarSpec | null | undefined,
  t: number,
  pose: PersonPose | 'wave' = 'idle',
  eyes: PersonEyes = '',
  dir = 0,
  scale = 1,
  phaseOffset = 0,
  isBoss = false,
  activity?: PersonActivity,
  facing?: MeetingFacing['view'] | 'sofa',
  foreground?: Foreground,
  gesture?: Greeting['pose']
) {
  const spec = normalizeAvatar(avatar, isBoss)
  const custom = replacesBody(spec)
  const frame = gesture ? Number(sin(t * 9) > 0) : custom ? 0 : pose === 'run' ? floor(t * 20 + phaseOffset) % RUN_CYCLE.length
    : pose === 'walk' ? floor(t * 11 + phaseOffset) % 4 : sin(t * 3 + phaseOffset) > 0.33 ? 1 : 0
  const look: PersonEyes = eyes && eyes !== 'neutral' ? eyes : ((t + phaseOffset * 0.711) % 4.6 < 0.17 ? 'blink' : '')
  const sprite = buildDollSprite(spec, pose === 'wave' ? 'raise' : pose, look, frame, t,
    facing ? 1 : dir, isBoss, gesture ?? (bodyArt(spec) && pose === 'wave' ? 'wave' : undefined), facing, activity, mouthOpen(activity, t))
  const rise = custom ? 0 : pose === 'run' ? [0, 0, 1, 3][frame % 4] : pose === 'walk' && frame % 2 === 0 ? 1 : 0
  if (facing && dir < 0) {
    ctx.save()
    ctx.translate(2 * x, 0)
    ctx.scale(-1, 1)
  }
  placeDoll(ctx, sprite, x, y - rise * scale, scale, foreground)
  if (facing && dir < 0) ctx.restore()
}

const meetingExpression: Record<NonNullable<MeetingBody['expression']>, PersonEyes> = {
  neutral: '', happy: 'smile', surprised: 'surprised', confused: 'focus',
  nervous: 'sad', angry: 'annoyed', proud: 'stars', shy: 'shy'
}

/** Both views render the same seated body and eye state, even at different zoom levels. */
export function drawMeetingPerson(
  ctx: CanvasRenderingContext2D, x: number, y: number, avatar: AvatarSpec,
  t: number, body: MeetingBody | undefined, facing: MeetingFacing, gaze: number, scale: number, phase = 0,
  activity?: PersonActivity, foreground?: Foreground
) {
  const gesture = body?.pose ?? 'sit'
  const rhythm = gesture === 'clap' ? 17 : gesture === 'nod' || gesture === 'shake' || gesture === 'wave' || activity === 'writing' ? 9 : 3
  const frame = sin(t * rhythm + phase) > 0 ? 1 : 0
  const blink = body?.eyes === 'closed' || (!body?.eyes && ((t + Math.abs(phase) * 0.711) % 4.6 < 0.17 || gesture === 'rest'))
  const eyes = blink ? 'blink' : body?.eyes === 'open' && body.expression === 'happy' ? 'stars' : meetingExpression[body?.expression ?? 'neutral']
  const standing = gesture === 'stand'
  const dir = facing.mirror ? -gaze : gaze
  const sprite = buildDollSprite(avatar, standing ? 'idle' : 'sit', eyes, frame, t + phase, dir, false, gesture, facing.view, activity, mouthOpen(activity, t + phase))
  ctx.save()
  ctx.translate(round(x), round(y))
  if (activity === 'waiting') {
    const breath = (1 + sin(t * 3)) / 2
    halo(ctx, 0, -12 * scale, (18 + breath * 4) * scale, '#ffc766bb')
    oval(ctx, 0, -scale, round((15 + breath * 3) * scale), round(3 * scale), '#ffd775bf')
  }
  if (facing.mirror) ctx.scale(-1, 1)
  const custom = replacesBody(avatar)
  if (standing) {
    // When rising, leave the chair planted on the same floor line.
    at(ctx, 0, 0, () => {
      meetingChair(ctx, facing.view, false)
      meetingChair(ctx, facing.view, true)
    }, scale)
  } else if (custom) at(ctx, 0, 0, () => meetingChair(ctx, facing.view, false), scale)
  const near = foreground ?? []
  if ('image' in sprite) {
    ctx.drawImage(sprite.image, -round((20 - sprite.dx) * scale), -round(((standing && !custom ? 46 : 42) - sprite.dy) * scale), round(40 * scale), round(44 * scale))
  } else placeDoll(ctx, sprite, 0, standing && !custom ? -4 * scale : 0, scale, near)
  if (!standing && custom) at(ctx, 0, 0, () => meetingChair(ctx, facing.view, true), scale)
  if (!foreground) near.forEach(paint => paint())
  ctx.restore()
}

export function drawAvatarSprite(
  canvas: HTMLCanvasElement,
  avatar?: AvatarSpec | null,
  full = false,
  isBoss = false,
  eyes: PersonEyes = '',
  activity?: PersonActivity,
  t = 0,
  gesture?: Greeting['pose']
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = false
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const bob = gesture ? Number(sin(t * 9) > 0) : activity && sin(t * (activity === 'writing' ? 9 : 3)) > .33 ? 1 : 0
  const spec = normalizeAvatar(avatar, isBoss)
  const sprite = buildDollSprite(spec, 'idle', eyes, bob, t, 0, isBoss, gesture, undefined, activity, mouthOpen(activity, t))
  if ('paint' in sprite) {
    const [w, h, ax, ay] = bodyExtent(bodyArt(spec))
    const scale = Math.min(canvas.width / w, canvas.height / h)
    placeDoll(ctx, sprite, (canvas.width - w * scale) / 2 + ax * scale, (canvas.height - h * scale) / 2 + ay * scale, scale)
    return
  }
  const img = sprite.image
  if (bodyArt(spec) && !full) {
    // Ears, wings and even the face may lie outside the usual head crop.
    ctx.drawImage(img, 0, 0, 40, 42, 0, 0, canvas.width, canvas.height)
  } else if (full) {
    ctx.drawImage(img, 0, 0, 40, 44, 0, 0, canvas.width, canvas.height)
  } else {
    ctx.drawImage(img, 4, 1, 32, 32, 0, 0, canvas.width, canvas.height)
  }
}

// ─── 116×136 Break-Out-Of-Frame Linxi Portrait (1:1 iipark-v2.js) ──────────

export type LinxiMood = 'listen' | 'think' | 'plan' | 'hire'

export function drawLinxiPortrait(
  canvas: HTMLCanvasElement,
  avatar?: AvatarSpec | null,
  mood: LinxiMood = 'listen',
  t = 0
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = false
  ctx.clearRect(0, 0, 116, 136)

  const spec = avatar ?? DEFAULT_SECRETARY_AVATAR
  const think = mood === 'think'
  const plan = mood === 'plan'
  const hire = mood === 'hire'

  const expression = think ? 'focus' : hire ? 'stars' : plan ? 'smile' : ''
  const portrait = portraitArt(spec)
  if (portrait) return drawCustomPortrait(canvas, portrait, mood, expression, t)
  if (bodyArt(spec)) {
    drawAvatarSprite(canvas, spec, true, false, expression, undefined, t)
    return
  }

  // Preserve Linxi's signature deep-teal hair for default 'ink' or 'teal', adapt dynamically for all others
  const hairKey: PaletteKey = spec.hair.color === 'ink' ? 'teal' : spec.hair.color
  const hairRamp = (PALETTE_RAMPS[hairKey] ?? PALETTE_RAMPS.teal).hair
  const outfitRamp = (PALETTE_RAMPS[spec.outfit.color] ?? PALETTE_RAMPS.teal).hair
  const tone = SKIN_TONES[spec.skin % SKIN_TONES.length] ?? SKIN_TONES[0]

  const black = '#10142c'
  const navy = '#162545'
  const teal = hairRamp[0]
  const sea = hairRamp[1]
  const surf = hairRamp[2]
  const mint = hairRamp[3]
  const tieDark = outfitRamp[0]
  const tieMid = outfitRamp[1]
  const tieSurf = outfitRamp[2]
  const tieHi = outfitRamp[3]
  const cream = tone.light
  const peach = tone.base
  const warm = tone.blush
  const rose = '#cb6070'
  const gold = '#ffbd60'
  const porcelain = '#edf5f1'
  const shadow = '#91a8bf'
  const blue = '#4f6b8d'

  const style = spec.hair.style
  const short = style === 'fringe' || style === 'buzz' || style === 'spiky'
  if (style === 'bun') {
    // High bun, layered back hair, rim lighting and hair stick
    oval(ctx, 36, 21, 18, 17, black)
    oval(ctx, 36, 20, 16, 15, teal)
    oval(ctx, 38, 22, 14, 15, navy)
    cutPoly(ctx, sea, 21, 18, 24, 11, 32, 6, 42, 5, 48, 10, 37, 8, 27, 13, 24, 20)
    cutPoly(ctx, surf, 22, 16, 24, 10, 32, 6, 39, 6, 30, 9)
    line(ctx, 18, 6, 48, 31, black, 4)
    line(ctx, 18, 6, 44, 29, gold, 2)
    star(ctx, 19, 7, cream, 3)
    cutPoly(ctx, black, 24, 34, 83, 33, 88, 57, 86, 75, 93, 85, 82, 81, 86, 94, 63, 105, 14, 99, 7, 91, 14, 92, 10, 87, 14, 69, 10, 76, 11, 62)
    cutPoly(ctx, teal, 24, 42, 36, 54, 33, 85, 22, 98, 12, 88, 19, 90, 15, 83, 20, 65, 13, 70)
    cutPoly(ctx, sea, 22, 46, 28, 53, 20, 73, 19, 84, 17, 79, 20, 60, 13, 68)
    cutPoly(ctx, black, 29, 50, 33, 58, 24, 82, 26, 95, 20, 91, 22, 77)
    cutPoly(ctx, teal, 79, 49, 86, 50, 84, 71, 88, 81, 82, 77, 83, 87, 75, 83)
  } else if (style === 'bob' || style === 'long') {
    const end = style === 'long' ? 118 : 79
    cutPoly(ctx, black, 16, 46, 21, 28, 35, 18, 76, 19, 91, 34, 93, 61, 101, end - 7,
      89, end, 86, end - 7, 79, end + 2, 24, end, 17, end - 4, 9, end - 3, 13, 65)
    cutPoly(ctx, teal, 19, 43, 32, 28, 82, 29, 89, 42, 93, end - 4, 86, end - 13, 79, end - 3,
      23, end - 3, 26, end - 12, 13, end - 6)
    cutPoly(ctx, sea, 20, 42, 26, 42, 22, 64, 17, end - 9, 17, 55)
    cutPoly(ctx, sea, 84, 35, 89, 45, 91, end - 10, 86, end - 19)
    line(ctx, 20, 47, 18, 60, surf, 2)
  } else {
    oval(ctx, 56, 42, 33, 31, black)
    oval(ctx, 56, 41, 31, 29, teal)
    cutPoly(ctx, black, 25, 44, 35, 54, 42, 68, 34, 76, 33, 69, 29, 71)
  }

  // Uniform & raised collar
  cutPoly(ctx, black, 2, 136, 7, 113, 9, 102, 14, 95, 40, 83, 48, 76, 48, 70, 68, 70, 69, 78, 80, 84, 100, 93, 105, 100, 114, 136)
  cutPoly(ctx, shadow, 4, 136, 11, 102, 16, 95, 41, 85, 48, 81, 72, 82, 97, 93, 103, 99, 112, 136)
  cutPoly(ctx, porcelain, 5, 136, 13, 103, 15, 97, 32, 89, 46, 85, 74, 84, 98, 95, 103, 104, 88, 124, 86, 136)
  cutPoly(ctx, cream, 7, 128, 12, 100, 16, 96, 38, 86, 33, 91, 17, 99)
  cutPoly(ctx, blue, 18, 100, 25, 110, 27, 122, 26, 136, 20, 136, 23, 121)
  cutPoly(ctx, shadow, 20, 103, 26, 107, 30, 124, 28, 136, 25, 136, 25, 116)
  cutPoly(ctx, navy, 33, 89, 44, 81, 69, 79, 82, 86, 74, 121, 63, 139, 48, 125)
  cutPoly(ctx, peach, 49, 69, 67, 73, 68, 84, 61, 92, 49, 85)
  cutPoly(ctx, rose, 49, 71, 67, 73, 67, 80, 58, 84, 49, 82)
  cutPoly(ctx, warm, 50, 79, 58, 84, 67, 80, 61, 89, 51, 84)
  cutPoly(ctx, shadow, 44, 80, 59, 91, 70, 79, 68, 115, 59, 126, 46, 105)
  cutPoly(ctx, cream, 45, 80, 58, 91, 51, 98, 43, 88)
  cutPoly(ctx, porcelain, 62, 90, 70, 80, 72, 88, 68, 97)
  cutPoly(ctx, tieDark, 56, 93, 64, 92, 67, 98, 63, 102, 69, 117, 60, 128, 54, 116, 58, 102, 53, 98)
  cutPoly(ctx, tieSurf, 56, 93, 65, 93, 61, 98, 54, 98)
  cutPoly(ctx, tieMid, 59, 101, 63, 102, 66, 117, 60, 123, 56, 116)
  cutPoly(ctx, tieHi, 59, 102, 60, 102, 59, 111, 56, 116)
  cutPoly(ctx, black, 30, 90, 43, 81, 47, 99, 64, 136, 50, 136, 29, 107, 35, 101, 27, 98)
  cutPoly(ctx, tieDark, 31, 90, 42, 84, 46, 101, 61, 135, 51, 135, 31, 107, 38, 101, 29, 97)
  cutPoly(ctx, tieMid, 31, 90, 41, 85, 45, 100, 58, 130, 36, 96)
  cutPoly(ctx, navy, 31, 107, 38, 102, 54, 131)
  line(ctx, 30, 97, 37, 101, gold)
  line(ctx, 33, 108, 51, 132, tieSurf)
  cutPoly(ctx, black, 71, 80, 85, 88, 88, 97, 80, 101, 85, 106, 59, 136, 54, 136, 69, 100)
  cutPoly(ctx, tieDark, 73, 83, 83, 89, 86, 96, 78, 101, 83, 106, 60, 134, 57, 134, 71, 100)
  cutPoly(ctx, tieMid, 73, 84, 80, 90, 74, 100, 60, 128, 71, 100)
  line(ctx, 78, 100, 85, 96, gold)
  line(ctx, 61, 132, 81, 107, tieSurf)
  box(ctx, 26, 113, 14, 11, navy, black, blue)
  campusMark(ctx, 33, 113, gold)

  // Face & neck shadows
  cutPoly(ctx, black, 32, 43, 38, 29, 79, 30, 86, 50, 82, 66, 75, 74, 65, 80, 58, 80, 43, 73, 35, 64)
  cutPoly(ctx, warm, 33, 44, 38, 31, 79, 32, 84, 49, 80, 66, 74, 72, 65, 78, 59, 78, 44, 72, 37, 63)
  cutPoly(ctx, peach, 40, 42, 61, 29, 82, 42, 82, 59, 79, 66, 73, 72, 65, 77, 59, 77, 45, 69, 39, 58)
  cutPoly(ctx, cream, 45, 49, 56, 43, 64, 36, 79, 45, 80, 59, 77, 65, 66, 68, 62, 72, 52, 67, 45, 61)
  oval(ctx, 35, 58, 5, 7, black)
  oval(ctx, 36, 58, 4, 6, warm)
  rect(ctx, 33, 55, 4, 4, rose)
  if (short) {
    cutPoly(ctx, warm, 38, 57, 45, 67, 58, 76, 68, 76, 61, 78, 43, 71)
    line(ctx, 64, 57, 66, 61, tone.shadow)
    line(ctx, 43, 60, 49, 60, warm)
    line(ctx, 74, 60, 78, 60, warm)
  } else {
    oval(ctx, 47, 62, 5, 2, '#ffa092')
    oval(ctx, 76, 62, 4, 2, '#ffa092')
    for (const x of [43, 46, 49, 74, 77]) line(ctx, x, 63, x + 1, 61, rose)
  }

  dot(ctx, 64, 61, warm)
  rect(ctx, 63, 62, 2, 1, rose)

  // Eyes with brows, lashes and reflected highlights
  for (const side of [-1, 1]) {
    const x = side < 0 ? 52 : 73
    at(ctx, x, 54, () => {
      if (short) {
        const lift = think || hire ? 3 : style === 'buzz' ? -1 : 1
        line(ctx, -5 * side, -8, 4 * side, -8 - lift, black, 2)
        line(ctx, 4 * side, -8 - lift, 7 * side, -7 - lift, black)
      } else if (hire || think) line(ctx, -5 * side, -7, 5 * side, -10, INK, 2)
      else {
        line(ctx, -5, -8, 0, -10, INK)
        line(ctx, 0, -10, 5, -9, INK)
      }
      if (plan && side === -1) {
        line(ctx, -6, 0, -2, -3, INK, 2)
        line(ctx, -2, -3, 5, 0, INK, 2)
        line(ctx, -5, -1, -8, -2, INK)
        return
      }
      if (short) {
        const dx = think ? 2 : 1
        oval(ctx, 0, 0, 6, 3, porcelain)
        oval(ctx, dx, 0, 4, 4, black)
        oval(ctx, dx, 0, 3, 3, teal)
        rect(ctx, dx - 2, -2, 4, 4, black)
        rect(ctx, dx - 2, 2, 5, 1, surf)
        rect(ctx, dx - 2, -2, 2, 2, cream)
        line(ctx, -6 * side, -2, 5 * side, -4, black, 2)
        dot(ctx, dx + 2, 1, mint)
        return
      }
      oval(ctx, 0, 0, 6, 4, '#fffdfa')
      const dx = think ? 2 : 1
      oval(ctx, dx, 0, 4, 5, black)
      oval(ctx, dx, 1, 3, 4, teal)
      rect(ctx, dx - 2, -2, 5, 4, navy)
      rect(ctx, dx - 1, 0, 3, 3, black)
      rect(ctx, dx - 2, 3, 5, 1, surf)
      dot(ctx, dx + 2, 2, mint)
      dot(ctx, dx, 4, mint)
      rect(ctx, dx - 2, -3, 2, 3, 'white')
      dot(ctx, dx + 2, 1, cream)
      cutPoly(ctx, black, -7, 0, -5, -4, -3, -5, 4, -5, 7, -2, 6, 0, 3, -3, -3, -3)
      line(ctx, side * 5, -3, side * 8, -5, black)
    })
  }

  // Mouth
  if (plan) {
    cutPoly(ctx, INK, 57, 67, 68, 67, 66, 72, 63, 73, 60, 72)
    rect(ctx, 60, 68, 7, 1, cream)
    rect(ctx, 61, 71, 4, 1, rose)
  } else if (hire || think) {
    rect(ctx, 60, 68, 6, 1, INK)
    dot(ctx, 59, 69, rose)
  } else {
    line(ctx, 58, 67, 61, 69, INK)
    rect(ctx, 61, 69, 4, 1, INK)
    line(ctx, 65, 68, 67, 67, INK)
    rect(ctx, 61, 71, 4, 1, warm)
  }

  if (style === 'buzz') {
    cutPoly(ctx, black, 24, 48, 22, 33, 26, 22, 39, 12, 58, 9, 75, 13, 86, 23, 90, 38,
      85, 53, 80, 36, 69, 29, 52, 31, 43, 35, 39, 50, 35, 45, 33, 52)
    cutPoly(ctx, teal, 26, 46, 25, 31, 34, 19, 49, 13, 68, 13, 81, 21, 88, 33, 85, 45,
      81, 33, 71, 26, 53, 28, 40, 32, 36, 43, 33, 40, 30, 49)
    cutPoly(ctx, sea, 26, 30, 32, 20, 46, 14, 67, 13, 78, 19, 84, 27, 70, 23, 53, 26, 39, 27, 29, 38)
    cutPoly(ctx, surf, 28, 28, 36, 19, 51, 14, 68, 15, 48, 18, 35, 25)
    for (let x = 34; x < 77; x += 6) {
      const y = 17 + Math.floor(Math.abs(x - 56) / 5)
      line(ctx, x, y, x + 2, y - 1, mint)
      rect(ctx, x + 1, y + 4, 2, 1, teal)
    }
    line(ctx, 28, 39, 36, 33, mint)
    line(ctx, 28, 42, 34, 38, surf)
  } else if (style === 'spiky') {
    cutPoly(ctx, black, 28, 54, 15, 41, 22, 42, 13, 27, 25, 31, 17, 14, 38, 19, 35, 6,
      51, 12, 62, 2, 64, 13, 82, 6, 79, 18, 96, 17, 88, 27, 99, 34, 89, 36, 94, 51,
      83, 46, 81, 37, 75, 32, 72, 40, 61, 30, 51, 42, 52, 34, 39, 46, 37, 54, 32, 47)
    cutPoly(ctx, teal, 27, 50, 19, 32, 29, 36, 22, 18, 41, 23, 39, 11, 51, 16, 60, 7,
      61, 17, 78, 10, 75, 21, 91, 20, 84, 28, 94, 33, 86, 34, 90, 46, 84, 41, 76, 27,
      71, 35, 61, 26, 56, 34, 57, 27, 36, 46, 33, 42)
    cutPoly(ctx, sea, 27, 22, 43, 26, 41, 14, 51, 19, 60, 9, 58, 24, 49, 27, 36, 39)
    cutPoly(ctx, sea, 61, 21, 77, 12, 72, 24, 87, 21, 81, 28, 71, 25, 69, 31)
    cutPoly(ctx, surf, 30, 23, 43, 27, 42, 17, 49, 25, 34, 32)
    line(ctx, 52, 21, 59, 12, surf, 2)
    line(ctx, 63, 21, 73, 15, mint)
    line(ctx, 79, 28, 85, 31, surf, 2)
    line(ctx, 34, 27, 39, 29, mint, 2)
  } else if (style === 'fringe') {
    cutPoly(ctx, black, 24, 52, 20, 31, 30, 17, 48, 9, 66, 10, 74, 14, 84, 12, 81, 18,
      95, 16, 90, 26, 96, 24, 93, 34, 86, 47, 79, 37, 75, 28, 63, 38, 50, 42, 58, 34,
      43, 43, 39, 54, 34, 42, 30, 52)
    cutPoly(ctx, teal, 26, 49, 23, 32, 32, 20, 49, 12, 65, 12, 75, 17, 91, 19, 84, 30,
      93, 27, 86, 42, 76, 24, 57, 38, 67, 27, 41, 42, 38, 48, 34, 37)
    cutPoly(ctx, sea, 24, 34, 35, 19, 50, 13, 66, 14, 78, 20, 90, 19, 81, 25, 68, 21,
      55, 30, 39, 36, 42, 31, 28, 40)
    cutPoly(ctx, surf, 27, 29, 36, 19, 51, 14, 65, 15, 46, 20, 40, 25)
    cutPoly(ctx, surf, 43, 31, 54, 23, 71, 19, 60, 23, 55, 27)
    line(ctx, 31, 25, 42, 20, mint)
    line(ctx, 72, 17, 80, 20, mint)
    line(ctx, 79, 28, 85, 36, sea, 2)
  } else if (style === 'bob') {
    cutPoly(ctx, black, 16, 59, 15, 38, 22, 22, 34, 13, 53, 9, 71, 11, 84, 18, 92, 32,
      94, 61, 89, 72, 82, 61, 81, 43, 75, 34, 76, 41, 59, 42, 56, 34, 54, 43,
      41, 45, 38, 60, 31, 73, 23, 76)
    cutPoly(ctx, teal, 17, 42, 22, 25, 36, 15, 55, 11, 72, 14, 85, 23, 91, 38, 90, 66,
      84, 56, 83, 39, 72, 27, 73, 39, 61, 40, 56, 28, 52, 41, 40, 42, 35, 57, 26, 70, 20, 60)
    cutPoly(ctx, sea, 19, 43, 24, 26, 37, 16, 54, 13, 71, 15, 82, 22, 88, 35, 80, 30,
      69, 24, 71, 36, 62, 38, 55, 23, 50, 38, 42, 39, 46, 28, 34, 39, 26, 64)
    cutPoly(ctx, surf, 23, 32, 32, 22, 46, 17, 68, 17, 79, 23, 61, 20, 43, 22, 32, 29)
    line(ctx, 29, 27, 42, 21, mint, 2)
    line(ctx, 67, 19, 78, 23, mint)
    line(ctx, 31, 38, 27, 51, surf, 2)
    line(ctx, 65, 29, 67, 35, surf)
  } else {
    // Side-swept fringe & highlights
    cutPoly(ctx, black, 20, 47, 21, 33, 26, 22, 37, 14, 50, 11, 67, 12, 79, 17, 86, 25, 90, 37, 88, 56, 83, 62, 81, 45, 72, 39, 67, 32, 59, 42, 48, 48, 54, 41, 42, 48, 39, 67, 34, 59, 31, 49, 25, 64)
    cutPoly(ctx, teal, 22, 46, 23, 33, 29, 22, 40, 15, 55, 12, 68, 14, 79, 20, 86, 29, 88, 42, 85, 54, 82, 43, 73, 38, 67, 28, 58, 40, 54, 42, 60, 35, 40, 47, 38, 60, 35, 53, 33, 43, 26, 58)
    cutPoly(ctx, sea, 23, 42, 25, 31, 32, 21, 42, 16, 54, 14, 67, 15, 78, 20, 84, 29, 72, 23, 62, 24, 55, 31, 39, 39, 32, 48, 34, 39, 27, 48)
    cutPoly(ctx, surf, 25, 32, 31, 23, 43, 16, 57, 14, 62, 15, 47, 18, 36, 23, 30, 31)
    cutPoly(ctx, navy, 23, 39, 33, 29, 29, 35, 26, 53, 24, 48)
    cutPoly(ctx, navy, 38, 41, 52, 34, 57, 27, 58, 32, 54, 37, 40, 45)
    cutPoly(ctx, navy, 67, 25, 76, 33, 78, 31, 86, 37, 85, 49, 82, 42, 72, 36)
    cutPoly(ctx, surf, 38, 26, 47, 22, 60, 21, 54, 24, 50, 24, 45, 29, 43, 27, 37, 31)
    cutPoly(ctx, mint, 32, 25, 39, 20, 49, 18, 42, 21, 38, 25)
    cutPoly(ctx, surf, 71, 21, 77, 22, 82, 28, 79, 27)
    rect(ctx, 49, 24, 3, 2, mint)
    dot(ctx, 53, 23, cream)
    rect(ctx, 74, 24, 3, 2, mint)
    line(ctx, 21, 39, 24, 28, mint)
    line(ctx, 83, 24, 87, 32, surf)
  }

  if (style === 'bun' || style === 'long') {
    // Gold hair pin & drop earring
    line(ctx, 25, 36, 38, 29, black, 3)
    line(ctx, 26, 36, 38, 29, gold, 2)
    star(ctx, 32, 33, cream, 4)
    star(ctx, 25, 40, gold, 2)
    rect(ctx, 33, 63, 3, 3, gold)
    line(ctx, 34, 65, 34, 72, cream)
    cutPoly(ctx, gold, 34, 68, 37, 73, 34, 78, 31, 73)
    dot(ctx, 33, 72, cream)
  }
  if (style === 'long') {
    cutPoly(ctx, black, 25, 50, 29, 65, 24, 94, 31, 114, 19, 104, 13, 86)
    cutPoly(ctx, teal, 24, 53, 26, 68, 20, 93, 27, 107, 17, 98, 15, 87)
    line(ctx, 23, 64, 17, 85, surf, 2)
    line(ctx, 16, 87, 21, 98, sea, 2)
    cutPoly(ctx, black, 87, 53, 91, 71, 101, 93, 92, 103, 89, 92, 82, 79)
    cutPoly(ctx, sea, 87, 59, 90, 76, 98, 93, 94, 99, 91, 91, 85, 77)
    line(ctx, 88, 77, 95, 94, surf)
  }
  if (spec.accessory === 'scarf') {
    cutPoly(ctx, black, 39, 80, 57, 87, 72, 81, 78, 89, 70, 99, 64, 98, 49, 124, 40, 118, 50, 97, 36, 90)
    cutPoly(ctx, tieMid, 40, 82, 57, 89, 71, 83, 75, 89, 69, 97, 63, 96, 48, 121, 43, 117, 53, 96, 38, 89)
    cutPoly(ctx, tieSurf, 39, 85, 60, 91, 72, 85, 70, 91, 57, 96, 47, 93)
    line(ctx, 43, 87, 58, 92, tieHi)
    line(ctx, 55, 99, 46, 116, tieSurf, 2)
    box(ctx, 58, 91, 7, 7, gold, tieDark, cream)
  }
  if (spec.accessory === 'phones') {
    for (const x of [22, 85]) {
      box(ctx, x, 45, 12, 22, tieMid, black, tieHi)
      box(ctx, x - 2, 49, 12, 15, navy, black, tieSurf)
      rect(ctx, x, 52, 5, 8, tieSurf)
      rect(ctx, x, 53, 2, 6, tieHi)
    }
    line(ctx, 27, 66, 39, 74, black, 2)
    line(ctx, 39, 74, 53, 71, black, 2)
    box(ctx, 49, 69, 8, 5, navy, black, gold)
  }

  // Signature glasses (shown by default unless user explicitly switched accessory to headphones/scarf)
  const showGlasses = spec.accessory === 'glasses' || spec.accessory === 'badge' || spec.accessory === null
  if (showGlasses) {
    at(ctx, 0, think ? -2 : 0, () => {
      line(ctx, 34, 50, 41, 52, black, 2)
      rect(ctx, 59, 52, 7, 2, navy)
      rect(ctx, 61, 52, 3, 1, gold)
      for (const x of [41, 64]) {
        rect(ctx, x, 48, 19, 2, navy)
        rect(ctx, x + 1, 49, 15, 1, teal)
        line(ctx, x, 49, x + 1, 58, navy, 2)
        line(ctx, x + 18, 49, x + 17, 58, navy, 2)
        line(ctx, x + 2, 59, x + 5, 61, teal)
        line(ctx, x + 14, 61, x + 17, 59, teal)
        rect(ctx, x + 5, 61, 10, 1, teal)
        rect(ctx, x + 2, 50, 2, 2, cream)
        if (think) line(ctx, x + 2, 56, x + 9, 50, '#ffffffb0', 2)
      }
    })
  }

  // Hand pushing glasses (think) vs holding glowing IIPark tablet (listen/plan/hire)
  if (think) {
    cutPoly(ctx, black, 81, 47, 85, 46, 90, 56, 96, 60, 101, 67, 98, 81, 109, 98, 112, 118, 98, 132, 83, 90, 83, 76, 78, 68, 80, 64, 85, 68, 87, 61)
    cutPoly(ctx, peach, 82, 48, 84, 48, 89, 57, 95, 61, 99, 67, 96, 79, 85, 80, 85, 75, 80, 68, 80, 66, 87, 71, 89, 63)
    line(ctx, 91, 61, 95, 68, warm)
    line(ctx, 87, 61, 90, 68, rose)
    rect(ctx, 84, 71, 3, 4, warm)
    cutPoly(ctx, navy, 82, 78, 98, 75, 104, 85, 86, 91)
    line(ctx, 86, 87, 100, 82, gold, 2)
    cutPoly(ctx, porcelain, 85, 91, 102, 86, 109, 102, 111, 121, 102, 132, 91, 124)
  } else {
    cutPoly(ctx, black, 67, 136, 77, 102, 111, 96, 102, 136)
    cutPoly(ctx, blue, 69, 136, 78, 104, 109, 98, 100, 136)
    cutPoly(ctx, navy, 71, 136, 80, 106, 108, 100, 99, 136)
    line(ctx, 80, 106, 105, 102, surf)
    campusMark(ctx, 89, 115, plan ? mint : gold)
    cutPoly(ctx, black, 52, 136, 51, 132, 61, 125, 65, 118, 69, 118, 68, 126, 76, 123, 80, 127, 76, 136)
    cutPoly(ctx, peach, 54, 136, 54, 132, 62, 126, 66, 119, 68, 119, 66, 128, 76, 125, 79, 127, 74, 136)
    line(ctx, 70, 130, 78, 127, warm)
    line(ctx, 70, 133, 76, 131, rose)
  }
}

// ─── Isometric Room Surfaces, Bridges, Decks & Furniture ──────────────────

const roomSurfaceCache = new Map<string, { lightKey: string; paint?: CampusLight['paint']; tile: HTMLCanvasElement }>()
const cityCache = new Map<string, { paint?: CampusLight['paint']; tile: HTMLCanvasElement }>()
const MAX_CITY_CACHE = 4

function quantizedLightKey(light: CampusLight) {
  const q = (v: number, steps = 16) => Math.round(v * steps)
  return [
    q(light.daylight), q(light.twilight), q(light.sunlight), q(light.cloud),
    q(light.fog), q(light.rain), q(light.snow),
    Math.round(light.azimuth / 6), Math.round(light.altitude / 4)
  ].join(',')
}

export function clearCampusCaches() {
  for (const { tile } of roomSurfaceCache.values()) releaseCanvas(tile)
  roomSurfaceCache.clear()
  for (const { tile } of cityCache.values()) releaseCanvas(tile)
  cityCache.clear()
  for (const { image } of spriteCache.values()) releaseCanvas(image)
  spriteCache.clear()
  for (const { tile } of studioDesks.values()) releaseCanvas(tile)
  studioDesks.clear()
  for (const sprite of haloSpriteCache.values()) releaseCanvas(sprite)
  haloSpriteCache.clear()
}

// Exposed metal trim catches snow and beads of water outside the glass.
function drawEave(ctx: CanvasRenderingContext2D, side: number, y: number, width: number, light: CampusLight) {
  const wet = light.rain * (light.paint?.rain?.coverage ?? 1)
  const frost = light.snow * (light.paint?.snow?.coverage ?? 1)
  if (!wet && !frost) return
  const snow = frost > wet
  const ink = snow ? light.paint?.snow : light.paint?.rain
  const rand = createRng(329 + side * width)
  ctx.save()
  ctx.globalAlpha = (0.45 + 0.55 * (snow ? light.snow : light.rain)) * (ink?.coverage ?? 1)
  line(ctx, 0, y, side * width, y + width / 2, ink?.reflection ?? (snow ? '#ebfaff' : '#89d9ef'), snow ? 2 : 1)
  for (let x = 3; x < width - 5; x += 6 + rand(13)) {
    const top = y + round(x / 2)
    if (snow) line(ctx, side * x, top - 1, side * (x + 5), top + 1, ink?.splash ?? '#f9fcff', 2)
    else dot(ctx, side * x, top - 1, ink?.splash ?? '#c4f3ff')
  }
  ctx.restore()
}

function drawSunbeams(ctx: CanvasRenderingContext2D, light: CampusLight, width: number) {
  if (!light.sunlight) return
  const direction = sin(light.azimuth * PI / 180)
  const offset = direction * width * 0.55
  const depth = width * (0.44 - 0.22 * sin(light.altitude * PI / 180))
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(-width, 0)
  ctx.lineTo(0, -width / 2)
  ctx.lineTo(width, 0)
  ctx.lineTo(0, width / 2)
  ctx.clip()
  const sun = light.paint?.sun
  ctx.globalAlpha = light.sunlight * 0.21 * (sun?.opacity ?? 1)
  for (const pane of [-1, 0, 1]) {
    const x = pane * 28 + 16 * direction
    const y = -width / 2 + Math.abs(x) / 2
    face(ctx, [[x, y], [x + 22, y], [x + 22 - offset, y + depth], [x - offset, y + depth]],
      sun?.beam ?? sun?.color ?? (light.twilight > 0.4 ? '#ffb55e' : '#fff5c3'))
  }
  ctx.restore()
}

// Each curtain stays behind that room's furniture. The common sky and weather are untouched.
function drawCurtains(ctx: CanvasRenderingContext2D, half: number, height: number) {
  for (const side of [false, true]) {
    for (let i = -half; i < half; i += 3) {
      sidePanel(ctx, side ? -half : i, side ? i : -half, 0, Math.min(3, half - i), height,
        i % 2 ? '#5a3454' : '#793f5b', side, null)
    }
    sidePanel(ctx, -half, -half, height - 1, 2 * half, 1, '#e9b573', side, null)
  }
}

// Shade the floor and rear walls only, leaving the shared bridges and adjacent rooms alone.
export function drawRoomShade(ctx: CanvasRenderingContext2D, opacity: number, radius: number, wall: number) {
  if (opacity <= 0) return
  ctx.save()
  ctx.globalAlpha *= clamp01(opacity)
  face(ctx, [[-radius, -wall], [0, -radius / 2 - wall], [radius, -wall],
    [radius, 0], [0, radius / 2], [-radius, 0]], '#071339')
  ctx.restore()
}

function drawLibraryDeck(ctx: CanvasRenderingContext2D, customFloor: boolean, light: CampusLight) {
  solid(ctx, -24, -24, -12, 48, 48, 12, '#367375', '#18465a', '#152b43', GRAPHITE)
  solid(ctx, -24, -24, -6, 48, 48, 2, '#417379', '#f7b668', '#cc7843')
  solid(ctx, -24, -24, -3, 48, 48, 3, '#dea267', '#7c5149', '#483646', GRAPHITE)
  for (let i = -24; i < 24; i += 4) strokeC(ctx, project(i, -24), project(i, 24), '#98644b')
  for (const [s, color] of [[16, '#25505a'], [15, '#dba658'], [14, '#2c7873']] as const) {
    solid(ctx, -s, -s, 0, 2*s, 2*s, 0, color, null, null)
  }
  if (customFloor) openFloor(ctx, false)
  drawSunbeams(ctx, light, 88)
  for (const side of [1, -1]) {
    ctx.save()
    ctx.scale(side, 1)
    solid(ctx, -24, -24, 0, 48, 3, 40, '#dfbe7c', '#103948', '#184952', GRAPHITE)
    solid(ctx, -24, -25, 40, 49, 5, 3, '#47a098', '#1a666f', '#163f53', GRAPHITE)
    strokeC(ctx, project(-24, -20, 40), project(24, -20, 40), '#ffd187', 2)
    solid(ctx, 21, -24, 0, 3, 7, 41, '#ffd891', '#bd7849', '#80503c', GRAPHITE)
    drawEave(ctx, 1, -91, 96, light)
    ctx.restore()
  }
}

let libraryFurniture: { count: number; art: HTMLCanvasElement } | undefined

/** Spines fill the six shelves in pairs. The plate keeps the exact count even after they fill. */
export function drawLibrary(ctx: CanvasRenderingContext2D, count: number) {
  if (libraryFurniture?.count !== count) {
    const art = makeOffscreen(208, 180, c => at(c, 104, 112, () => {
      const colors = ['#feaa56', '#ee6860', '#6cd4cd', '#e3cf8b', '#719fdd', '#b4da72', '#ce86b1']
      for (const side of [1, -1]) {
        c.save()
        c.scale(side, 1)
        solid(c, -18, -21, 0, 39, 5, 36, '#b8784a', '#302635', '#563d40', INK)
        solid(c, -18, -21, 36, 39, 6, 2, '#cf8250', LIP, SHADE, INK)
        for (let row = 0; row < 3; row++) {
          const z = row*11 + 3
          // Paint the front of each shelf in elevation so its top never masks the row below.
          sidePanel(c, -18, -15, z, 39, 9, '#382b39', false, null)
          sidePanel(c, -18, -15, z - 2, 39, 2, '#c17b49', false, null)
          strokeC(c, project(-18, -15, z), project(21, -15, z), '#ffcb80')
          for (let col = 0; col < 16; col++) {
            const i = (row*16 + col)*2 + (side < 0 ? 1 : 0)
            if (i >= count) break
            const u = -16 + col*2 + Math.floor(col/4)
            const h = 6 + (i*7 + row) % 4
            sidePanel(c, u, -15, z, 1.7, h, colors[(i*3 + row) % colors.length], false, null)
            sidePanel(c, u, -15, z + h - 2, 1.5, 1, '#fff0bc', false, null)
          }
        }
        for (const u of [-18, 0, 20]) {
          sidePanel(c, u, -15, 0, 1, 36, '#d29354', false, '#8c533d')
          sidePanel(c, u, -15, 30, 1, 4, LIP, false, null)
        }
        c.restore()
      }
      // The illuminated open book above the stacks is visible from either approach.
      halo(c, 0, -88, 29, '#ffca687a')
      for (const side of [-1, 1]) {
        c.save()
        c.scale(side, 1)
        for (let x = 0; x <= 19; x++) {
          const y = -96 - Math.round(4*Math.sin(x/8))
          rect(c, x, y, 1, 15, '#c47c40')
          rect(c, x, y - 1, 1, 13, x < 2 ? '#f1b45d' : '#fff5c8')
          if (x > 4 && x < 16) for (const lineY of [3, 6, 9]) rect(c, x, y + lineY, 1, 1, '#daa25a')
        }
        c.restore()
      }
      rect(c, 6, -93, 3, 12, '#cd4e49')
      drawPlant(c, 59, 1, .62)
      oval(c, 0, 14, 32, 9, '#23152960')
      solid(c, -4, -4, 0, 18, 15, 10, '#ac6d46', '#955239', '#603a36', INK)
      solid(c, -6, -6, 10, 22, 19, 3, '#f1b76d', '#c67c49', '#89543b', INK)
      solid(c, 1, 0, 13, 11, 7, 2, LIGHT, '#b97847', LIP, SHADE)
      strokeC(c, project(6, 0, 15), project(6, 7, 15), '#b88460')
      rect(c, -20, -21, 2, 16, BRASS)
      oval(c, -19, -20, 9, 4, '#217266')
      line(c, -27, -19, -11, -19, LIP, 2)
      halo(c, -19, -17, 19, '#ffd47c7a')
    }))
    libraryFurniture = { count, art }
  }
  ctx.drawImage(libraryFurniture.art, -104, -112)
}

function drawFloorTile(ctx: CanvasRenderingContext2D, variant: 'meeting' | number, light: CampusLight, customFloor: boolean, closed: boolean) {
  const glass = variant === 'meeting'
  const rand = createRng(80 + (glass ? -2 : variant))
  const [col, low, high] = glass
    ? [AQUA, '#246b81', '#dbffff']
    : STUDIO_PIGMENTS[variant % STUDIO_PIGMENTS.length]

  solid(ctx, -24, -24, -12, 48, 48, 10, '#55637a', '#27374e', '#152338', GRAPHITE)
  solid(ctx, -24, -24, -6, 48, 48, 2, '#4b95a5', '#4d8493', '#366478')
  solid(ctx, -24, -24, -4, 48, 48, 4, '#958075', '#62728a', '#39495e', '#92a3b9')

  const tiles = glass ? ['#6ba1ae', '#90bdbe'] : ['#9d785f', '#b68b68']
  for (let i = -24; i < 24; i += 4) {
    solid(ctx, -24, i, 0, 48, 4, 0, tiles[(i / 4 + 6) % 2], null, null)
    strokeC(ctx, project(-24, i), project(24, i), '#38244244')
    for (let j = -20 + ((i / 4) % 2) * 5; j < 24; j += 13) {
      strokeC(ctx, project(j, i), project(j, i + 4), '#4e353944')
    }
  }
  solid(ctx, -16, -16, 0, 33, 33, 0, low, null, null, high)
  solid(ctx, -15, -15, 0, 31, 31, 0, low, null, null, col)
  if (customFloor) openFloor(ctx, false)
  if (!closed) drawSunbeams(ctx, light, 88)
  const pane = skyColor(light, 0x1c374a, 0x78b9d1, 0xe79270, 1)

  for (let k = 0; k < 2; k++) {
    const a = k === 0
    solid(
      ctx,
      -24,
      -24,
      0,
      a ? 2 : 48,
      a ? 48 : 2,
      34,
      glass ? '#87c5e4' : '#8093ad',
      glass ? '#3a8bad88' : '#35465e',
      glass ? '#6fced479' : '#23394d',
      '#1b2e42'
    )
    for (let i = 0; i < 3; i++) {
      const s = i * 14 - 20
      const front = (offset: number, z: number, w: number, h: number, c: string, b?: string | null) =>
        sidePanel(ctx, a ? -21 : s + offset, a ? s + offset : -21, z, w, h, c, a, b)
      front(0, 6, 12, 25, glass ? '#8deffd61' : '#34516a')
      front(1, 9, 10, 19, glass ? '#acfaff55' : pane, '#8aa5b8')
      for (let j = 0; j < 3; j++) {
        front(j * 3 + 2, 11, 1, 5 + rand(10), glass ? '#dbffff79' : '#65acbb52', null)
      }
      front(0, 30, 12, 1, high, null)
    }
    solid(ctx, -24, -24, 34, a ? 2 : 48, a ? 48 : 2, 2, '#b6d5de', '#718799', '#526379')
    drawEave(ctx, a ? -1 : 1, -84, 96, light)
  }

  if (closed) drawCurtains(ctx, 21, 31)
  // Side door with illuminated lintel
  sidePanel(ctx, -20, 5, 0, 13, 28, '#173048', true, high)
  sidePanel(ctx, -20, 6, 1, 11, 24, glass ? '#7bc3ce' : '#36536a', true, GRAPHITE)
  sidePanel(ctx, -20, 8, 14, 7, 8, col, true)
  rect(ctx, -71, -8, 3, 2, LIGHT)

  if (!glass) {
    // Neon accent strips around floating base
    for (const d of [false, true]) {
      sidePanel(ctx, d ? 24 : -23, d ? -23 : 24, -6, 46, 2, col, d, null)
      for (let n = 0; n < 3; n++) {
        sidePanel(ctx, d ? 24 : 10 + 3 * n, d ? 10 + 3 * n : 24, -10, 1, 2, high, d, null)
      }
    }
    // Bookshelf / project library dossier rack on right wall
    solid(ctx, 7, -21, 0, 13, 4, 17, '#ffdda2', '#855748', '#563843', GRAPHITE)
    solid(ctx, 7, -22, 4, 13, 6, 2, WOOD, SHADE, INK)
    for (let j = 0; j < 5; j++) {
      sidePanel(ctx, 8 + 2 * j, -16, 6, 1, 5 + rand(6), [col, LIGHT, '#75c4cd'][j % 3], false, null)
    }

    const idx = typeof variant === 'number' ? variant : 0
    sidePanel(ctx, -9, -21, 9, 15, 16, '#283653', false, ALUMINUM)
    for (let j = 0; j < 5; j++) {
      sidePanel(ctx, -8 + 3 * j, -21, 11, 2, [4, 8, 5, 11, 7][(idx + j) % 5], j % 2 ? high : col, false, null)
    }
    if (idx % 2) {
      drawPlant(ctx, 61, -28, 0.52, idx === 3)
    } else {
      box(ctx, 59, -40, 11, 13, low, GRAPHITE, high)
      rect(ctx, 61, -37, 7, 6, '#18263f')
      star(ctx, 64, -34, col, 2)
    }
  } else {
    // Foreground glazing and furniture are depth-sorted with the occupants.
    for (const side of [false, true]) {
      sidePanel(ctx, side ? 24 : -23, side ? -23 : 24, -6, 46, 2, '#63aecc', side, null)
    }
    drawPlant(ctx, 70, -7, 0.57)
  }

  // Daylight washes out the warm lamp cones, but leaves their fittings visible.
  const lampPower = 1 - 0.72 * light.daylight - 0.22 * light.sunlight
  ctx.save()
  for (const i of [-1, 1]) {
    const x = 43 * i
    const y = -52
    ctx.globalAlpha = lampPower
    halo(ctx, x, y, 33, '#ffc35b82')
    ctx.globalAlpha = 1
    line(ctx, x, y - 6, x, y + 1, GRAPHITE, 2)
    oval(ctx, x, y + 2, 6, 3, '#eb9846')
    rect(ctx, x - 5, y + 2, 10, 2, '#fff6b1')
    ctx.globalAlpha = lampPower
    face(ctx, [[x - 5, y + 4], [x + 5, y + 4], [x + 22, y + 39], [x - 23, y + 39]], '#ffce5920')
  }
  if (!glass) halo(ctx, 0, -13, 55, '#ffb04d40')
  ctx.restore()
  for (const i of [0, 1]) {
    for (let j = 0; j < 3; j++) {
      const q = 13 + j * 3
      rect(ctx, i ? 2 * q : -2 * q, q + 6, 3, 2, col)
    }
  }
}

function drawCity(ctx: CanvasRenderingContext2D, light: CampusLight) {
  const rand = createRng(293)
  const sky = ctx.createLinearGradient(0, -108, 0, -32)
  sky.addColorStop(0, skyColor(light, 0x101d50, 0x4082c2, 0x564d93, 0))
  sky.addColorStop(0.55, skyColor(light, 0x294b88, 0x83d7ec, 0xf58a77, 1))
  sky.addColorStop(1, skyColor(light, 0x556fa3, 0xfff2cc, 0xffcf88, 2))
  rect(ctx, -124, -120, 248, 120, sky)
  ctx.globalAlpha = (1 - light.daylight) * (1 - light.cloud) * (1 - light.fog)
  for (let n = 0; n < 80; n++) dot(ctx, rand(220) - 110, -108 + rand(64), '#efffffbb')
  halo(ctx, -43, -78, 24, '#a8ffff99')
  oval(ctx, -43, -78, 7, 7, '#fff7ce')
  star(ctx, 21, -90, '#a2e9ff', 2)
  if (light.altitude > 0) {
    const x = round(74 * sin(light.azimuth * PI / 180))
    const y = -54 - round(48 * sin(light.altitude * PI / 180))
    const sun = light.paint?.sun
    ctx.globalAlpha = (1 - light.cloud) * (1 - light.fog) * (sun?.opacity ?? 1)
    halo(ctx, x, y, 30, sun?.color ?? '#ffe98ad9')
    oval(ctx, x, y, 8, 8, sun?.color ?? '#fff9cc')
  }
  ctx.globalAlpha = 1
  at(ctx, -124, -120, () => drawClouds(ctx, 248, 80, light, 0, 1))
  const distant = skyColor(light, 0x40588a, 0x86a4bd, 0x9a788a)
  const towers = [skyColor(light, 0x1d3460, 0x406886, 0x533f63), skyColor(light, 0x253e71, 0x527d97, 0x754f65)]
  const windows = [skyColor(light, 0x6db4e0, 0x8ab8cd, 0xeda58e), skyColor(light, 0xffd995, 0xaad8e2, 0xffda94)]
  for (let x = -124; x < 124; x += 6) {
    rect(ctx, x, -43 - rand(23), 6, 67, distant)
  }
  for (let x = -124; x < 124;) {
    const w = 8 + rand(9)
    const y = -37 - rand(27) - (x > 10 && x < 38 ? 18 : 0)
    rect(ctx, x, y, w, -y, towers[rand(2)])
    rect(ctx, x, y, w, 1, '#71b2dc')
    if (rand(3) === 0) {
      rect(ctx, x + 4, y - 7, 1, 7, GRAPHITE)
      dot(ctx, x + 4, y - 7, '#ffac9a')
    }
    for (let i = 2; i < w - 1; i += 4) {
      for (let j = y + 3; j < 0; j += 4) {
        if (rand(2)) rect(ctx, x + i, j, 2, 2, windows[rand(3) ? 0 : 1])
      }
    }
    x += w + 1
  }
  ctx.globalAlpha = Math.min(0.8, (light.paint?.fog ? 0 : 0.64 * light.fog) + 0.16 * (light.rain + light.snow))
  rect(ctx, -124, -120, 248, 120, sky)
  ctx.globalAlpha = 1
  for (const x of [-86, -24, 58, 122]) {
    line(ctx, x, -100, x - 48, 0, '#acfbff15', 6)
    line(ctx, x + 8, -100, x - 40, 0, '#acfbff25', 2)
  }
}

export function drawSkyline(ctx: CanvasRenderingContext2D, light: CampusLight, panoramic = false, t = 0) {
  const lKey = quantizedLightKey(light)
  const existing = cityCache.get(lKey)
  let city = existing && existing.paint === light.paint ? existing.tile : undefined
  if (!city) {
    if (existing) {
      releaseCanvas(existing.tile)
      cityCache.delete(lKey)
    }
    while (cityCache.size >= MAX_CITY_CACHE) {
      const oldest = cityCache.entries().next().value
      if (!oldest) break
      cityCache.delete(oldest[0])
      releaseCanvas(oldest[1].tile)
    }
    city = makeOffscreen(248, 120, tile => at(tile, 124, 120, () => drawCity(tile, light)))
    cityCache.set(lKey, { paint: light.paint, tile: city })
  }
  ctx.save()
  if (!panoramic) {
    ctx.translate(0, OFFICE_CENTER_Y)
    const scale = OFFICE_RADIUS / 124
    const wall = 68 / scale
    ctx.scale(scale, scale)
    ctx.beginPath()
    ctx.moveTo(-124, -wall)
    ctx.lineTo(0, -62 - wall)
    ctx.lineTo(124, -wall)
    ctx.lineTo(124, 0)
    ctx.lineTo(0, -62)
    ctx.lineTo(-124, 0)
    ctx.clip()
  }
  ctx.translate(-124, -120)
  ctx.drawImage(city, 0, 0)
  if (light.paint) {
    // The moving weather outside the glass must not be baked into the cached skyline.
    ctx.beginPath()
    ctx.rect(0, 0, 248, 120)
    ctx.clip()
    ctx.scale(0.5, 0.5)
    light.paint.outdoor(ctx, { cx: 248, cy: 120, w: 248, h: 120, scale: 0.5 }, light, t)
  }
  ctx.restore()
}

// Grow toward the windows so the front edge, staircase and road still meet.
export { OFFICE_RADIUS }
export const OFFICE_CENTER_Y = -20
export const OFFICE_TOP = 174
export const OFFICE_DOOR = project(OFFICE_AISLE_U, 31)
const doorHalfWidth = 6
// Along the front railing, on the visitor's side of the desk (+u).
export const SOFA_SEATS = [22, 10, -2, -14, -26] as const
export const SECRETARY_SEAT = project(-29, 19)
export const SECRETARY_DESK = project(-21, 19)

function drawBossOffice(ctx: CanvasRenderingContext2D, light: CampusLight, customFloor: boolean, closed: boolean, customRailing: boolean) {
  // The office and entry alcove share a floor from -51 to 31 on both isometric axes.
  solid(ctx, -50, -50, -28, 80, 80, 21, '#43516c', '#22304a', '#17233d', GRAPHITE)
  for (const right of [false, true]) {
    for (let u = -48; u < 29; u += 4) {
      sidePanel(ctx, right ? 30 : u, right ? u : 30, -24, 2, 14, '#475478', right, null)
    }
  }
  solid(ctx, -51, -51, -10, 82, 82, 4, '#b37b50', '#915638', '#60393a', GRAPHITE)
  solid(ctx, -51, -51, -7, 82, 82, 2, LIP, LIP, BRASS)
  solid(ctx, -51, -51, -5, 82, 82, 5, '#905438', '#57353b', '#412838', GRAPHITE)
  for (let v = -50; v < 30; v += 5) {
    solid(ctx, -50, v, 0, 80, 5, 0, v % 2 ? '#b8714e' : '#a96146', null, null, '#7e493d')
  }
  for (const inset of [0, 2]) {
    solid(ctx, -39 + inset, -39 + inset, 0, 54 - 2 * inset, 46 - 2 * inset, 0, '#16445a', null, null, '#f5bd71')
  }

  if (customFloor) openFloor(ctx, true)
  if (closed) at(ctx, 0, OFFICE_CENTER_Y, () => drawCurtains(ctx, 41, 68))
  else at(ctx, 0, OFFICE_CENTER_Y, () => drawSunbeams(ctx, light, OFFICE_RADIUS - 6))
  for (const sign of [-1, 1]) {
    for (const d of [40, 80, 120, 162]) {
      const x = sign * d
      const y = -170 + d / 2
      rect(ctx, x - 2, y, 4, 68, GRAPHITE)
      rect(ctx, x, y, 1, 68, '#90acc6')
    }
    for (const y of [-170, -106]) {
      line(ctx, 0, y, sign * 162, y + 81, GRAPHITE, 5)
      line(ctx, 0, y + 1, sign * 162, y + 82, '#b86c43', 3)
      line(ctx, 0, y + 2, sign * 162, y + 83, '#ffe390')
    }
    drawEave(ctx, sign, -170, 162, light)
    const x = sign * 100
    line(ctx, x, -119, x, -93, GRAPHITE)
    halo(ctx, x, -93, 24, '#ffbd5eab')
    box(ctx, x - 4, -99, 9, 13, '#ffc660', '#9b5a3c', LIP)
    rect(ctx, x - 2, -97, 5, 10, LIGHT)
  }
  // The glass wraps the entire front except the single entrance on the left.
  const rail = (side: number, from: number, to: number) => {
    sidePanel(ctx, side === 1 ? 31 : 31 - to / 2, side === 1 ? 31 - to / 2 : 31,
      0, (to - from) / 2, 12, '#70e1ef36', side === 1, '#91c8ce')
    for (let d = from; d < to; d += 30) rect(ctx, d * side - 1, 50 - d / 2, 2, 12, '#c3eeff99')
    line(ctx, side * from, 50 - from / 2, side * to, 50 - to / 2, '#fff1b1', 2)
  }
  if (!customRailing) {
    rail(1, 0, OFFICE_RADIUS)
    rail(-1, 0, -OFFICE_DOOR[0] - 2 * doorHalfWidth)
    rail(-1, -OFFICE_DOOR[0] + 2 * doorHalfWidth, OFFICE_RADIUS)
  }
  cutPoly(ctx, GRAPHITE, -11, -162, 0, -168, 11, -162, 11, -105, 0, -99, -11, -105)
  for (const x of [-9, 9]) rect(ctx, x, -160, 1, 52, '#bc8157')
  halo(ctx, 0, -134, 21, '#ffb4537f')
  campusMark(ctx, 0, -138, '#ffdf8c')
  drawPlant(ctx, 140, -22, 1.03)

  // Two rows of project dossiers on the right return.
  solid(ctx, 3, -43, 0, 20, 6, 27, '#f5bd71', '#472c36', '#71413c', GRAPHITE)
  for (const z of [2, 14]) {
    sidePanel(ctx, 3, -37, z, 20, 2, WOOD, false, null)
    for (let j = 0; j < 6; j++) {
      const x = 4 + j * 3
      sidePanel(ctx, x, -37, z + 2, 2, 7 + (j + z) % 3, [LIP, '#bf694d', AQUA, '#6190bc'][j % 4], false, null)
      sidePanel(ctx, x, -37, z + 4, 2, 1, LIGHT, false, null)
    }
  }
}

export function getRoomSurface(variant: 'boss' | 'meeting' | 'library' | number, light: CampusLight, customFloor = false, closed = false, streetView = false, customRailing = false): HTMLCanvasElement {
  const key = (streetView ? 'street-' : '') + (typeof variant === 'number' ? `s${variant % 6}` : variant) +
    (customFloor ? '-open' : '') + (closed ? '-curtain' : '') + (customRailing ? '-no-rail' : '')
  const lightKey = quantizedLightKey(light)
  const existing = roomSurfaceCache.get(key)
  if (existing && existing.lightKey === lightKey && existing.paint === light.paint) return existing.tile
  if (existing) releaseCanvas(existing.tile)
  const tile = variant === 'boss'
    ? makeOffscreen(344, OFFICE_TOP + 92, ctx => at(ctx, 172, OFFICE_TOP, () => drawBossOffice(ctx, light, customFloor, closed, customRailing)))
    : variant === 'library'
    ? makeOffscreen(204, 166, ctx => at(ctx, 102, 98, () => drawLibraryDeck(ctx, customFloor, light)))
    : makeOffscreen(204, 156, ctx => at(ctx, 102, 88, () => {
      if (streetView) {
        // Cut the rear wall down to a railing along the entrance walk. In this
        // projection the floor edge at v = -24 follows y = x / 2 - 48.
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(-102, -105)
        ctx.lineTo(102, -3)
        ctx.lineTo(102, 68)
        ctx.lineTo(-102, 68)
        ctx.clip()
      }
      drawFloorTile(ctx, variant, light, customFloor, closed)
      if (streetView) {
        ctx.restore()
        solid(ctx, -24, -24, 0, 48, 2, 6, '#b7d9db', '#477282', '#25415b', GRAPHITE)
        strokeC(ctx, project(-23, -22, 5), project(23, -22, 5), AQUA)
      }
    }))
  roomSurfaceCache.set(key, { lightKey, paint: light.paint, tile })
  return tile
}

export const STUDIO_SEAT_X = -11
export const BOSS_GUEST_V = -23
export const BOSS_DESK = project(-26, BOSS_GUEST_V + 3)
const chair = project(-5, -3)
const monitor = project(8, -10, 13)
export const BOSS_SEAT: [number, number] = [BOSS_DESK[0] + chair[0], BOSS_DESK[1] + chair[1]]
export const BOSS_MONITOR: [number, number] = [BOSS_DESK[0] + monitor[0], BOSS_DESK[1] + monitor[1]]

function drawComputerUser(
  ctx: CanvasRenderingContext2D, spec: AvatarSpec, x: number, y: number,
  scale: number, typing: boolean, eyes: PersonEyes, bob: number, boss = false,
  activity?: PersonActivity, t = 0, action?: PersonPose, gesture?: MeetingBody['pose'], foreground?: Foreground
) {
  const sprite = buildDollSprite(spec, typing ? 'keyboard' : 'desk', eyes, bob, t, 1, boss,
    gesture, undefined, activity, mouthOpen(activity, t), action)
  placeDoll(ctx, sprite, x, y, scale, foreground)
}

function drawKeyboard(ctx: CanvasRenderingContext2D, x: number, y: number) {
  at(ctx, x, y, () => {
    solid(ctx, -2, -4, 0, 4, 8, 1, '#244458', GRAPHITE, GRAPHITE, GRAPHITE)
    for (let row = -1; row <= 1; row++) {
      for (let col = -3; col <= 3; col++) {
        const [kx, ky] = project(row, col, 1)
        rect(ctx, kx - 1, ky, 2, 1, row === 1 ? '#99bcce' : LIGHT)
      }
    }
  })
}

function drawDeskArm(
  ctx: CanvasRenderingContext2D, spec: AvatarSpec, side: number, x: number, y: number
) {
  const shoulder = STUDIO_SEAT_X + (side < 0 ? -4 : 6)
  const elbow = y < -24 ? STUDIO_SEAT_X + side * 12 : side < 0 ? -13 : 0
  const height = y < -24 ? -22 : -15
  drawArm(ctx, spec, [shoulder, -19], [elbow, height], [x, y])
}

function drawArm(
  ctx: CanvasRenderingContext2D, spec: AvatarSpec,
  [sx, sy]: [number, number], [ex, ey]: [number, number], [x, y]: [number, number]
) {
  if (replacesBody(spec)) return
  const coat = PALETTE_RAMPS[spec.outfit.color].coat
  const skin = SKIN_TONES[spec.skin % SKIN_TONES.length]
  for (const size of [5, 3]) {
    const half = floor(size / 2)
    const color = size === 5 ? INK : coat
    line(ctx, sx - half, sy - half, ex - half, ey - half, color, size)
    line(ctx, ex - half, ey - half, x - half, y - half, color, size)
  }
  bevel(ctx, x - 3, y - 3, 7, 7, INK)
  bevel(ctx, x - 2, y - 2, 5, 5, skin.shadow)
  rect(ctx, x - 2, y - 2, 4, 3, skin.base)
}

const EMPLOYEE_WAVE_DELAY = 0.38
const EMPLOYEE_WAVE_DURATION = 0.82
export const EMPLOYEE_GREETING_END = EMPLOYEE_WAVE_DELAY + EMPLOYEE_WAVE_DURATION

// The boss waves first. The seated employee turns left and waves back.
export function drawGreeting(
  ctx: CanvasRenderingContext2D, spec: AvatarSpec, x: number, y: number, t: number,
  greetingAge: number | undefined, isBoss: boolean, activity?: PersonActivity, foreground?: Foreground
) {
  const age = (greetingAge ?? -1) - (isBoss ? 0 : EMPLOYEE_WAVE_DELAY)
  const duration = isBoss ? 0.5 : EMPLOYEE_WAVE_DURATION
  const lift = easeSmooth(Math.min(age, duration - age) / 0.16)
  const sway = sin(age * 2 * Math.PI * (isBoss ? 1 : 2) / duration)
  const eyes = lift > 0.6 ? 'smile' : (t + (isBoss ? 0 : 1.3)) % 4.6 < 0.17 ? 'blink' : ''
  at(ctx, x, y, () => {
    if (!isBoss) ctx.scale(-1, 1)
    const wave = bodyArt(spec) && lift > 0 ? 'wave' : undefined
    drawComputerUser(ctx, spec, 0, 0, 1, false, eyes, sin(t * 3) > 0.33 ? 1 : 0, isBoss, activity, wave ? age : t, undefined, wave, foreground)
    drawArm(ctx, spec, [-7, -12], [-8, -8], [-5, -6])
    drawArm(ctx, spec, [6, -12], [10 + 2 * lift, -8 - 3 * lift],
      [9 + (9 + 1.5 * sway) * lift, -6 - 12 * lift])
  }, isBoss ? 1 : 0.91)
}

// Local coordinates use the employee's shoulder and keyboard as the origin for
// all three desks. The far hand lands higher up the angled keyboard.
function drawTypingHands(ctx: CanvasRenderingContext2D, spec: AvatarSpec, clock: number) {
  if (replacesBody(spec)) return
  const tap = sin(clock * 23)
  for (const side of [1, -1]) {
    const x = side * 4 + round(sin(clock * 6 + side))
    const keyY = -12 - side * 2
    const lift = round((1 - side * tap) * 2)
    if (!lift) rect(ctx, x - 2, keyY + 1, 5, 2, AQUA)
    drawDeskArm(ctx, spec, side, x, keyY - 2 - lift)
  }
}

// Each studio owns at most one desk image. Keep the exact screen scale and
// fractional origin so its pixel edges stay aligned with the animated hands.
const MAX_STUDIO_DESKS = 64
const studioDesks = new Map<object, {
  scale: number; dx: number; dy: number; tile: HTMLCanvasElement
}>()

function drawStudioDesk(ctx: CanvasRenderingContext2D, deskProps: readonly DeskProp[] | undefined,
  clock: number, flowering: boolean, stationaryPod?: object) {
  if (!stationaryPod) return paintDesk(ctx)
  const { a: scale, e, f } = ctx.getTransform()
  // Allow for the lamp glow on the left and the figurine above the monitor.
  const left = floor(e - 40 * scale)
  const top = floor(f - 44 * scale)
  const dx = e - left
  const dy = f - top
  let sprite = studioDesks.get(stationaryPod)
  if (!sprite || sprite.scale !== scale || sprite.dx !== dx || sprite.dy !== dy) {
    if (sprite) {
      releaseCanvas(sprite.tile)
      studioDesks.delete(stationaryPod)
    } else if (studioDesks.size >= MAX_STUDIO_DESKS) {
      const oldest = studioDesks.entries().next().value
      if (oldest) {
        releaseCanvas(oldest[1].tile)
        studioDesks.delete(oldest[0])
      }
    }
    const tile = makeOffscreen(Math.ceil(92 * scale) + 2, Math.ceil(74 * scale) + 2, ink => {
      ink.setTransform(scale, 0, 0, scale, dx, dy)
      paintDesk(ink)
    })
    sprite = { scale, dx, dy, tile }
    studioDesks.set(stationaryPod, sprite)
  } else {
    studioDesks.delete(stationaryPod)
    studioDesks.set(stationaryPod, sprite)
  }
  ctx.save()
  ctx.resetTransform()
  ctx.drawImage(sprite.tile, left, top)
  ctx.restore()
  drawMonitorLight(ctx, ...project(10, 0, 11), AQUA, clock)

  function paintDesk(ctx: CanvasRenderingContext2D) {
    solid(ctx, -2, -11, 0, 15, 24, 8, '#553f39', '#794e3f', '#51353a', GRAPHITE)
    solid(ctx, -4, -13, 8, 18, 28, 3, '#ffc784', '#af654a', '#9f6441', GRAPHITE)
    const rightProp = deskProps?.find(p => p.slot === 'desk_right')
    if (rightProp) drawDeskPropItem(ctx, ...project(9, -9, 11), rightProp)
    drawKeyboard(ctx, ...project(0, 0, 11))
    drawMonitor(ctx, ...project(10, 0, 11), AQUA, stationaryPod ? null : clock, deskProps?.find(p => p.slot === 'monitor'))
    const leftProp = deskProps?.find(p => p.slot === 'desk_left')
    if (leftProp) drawDeskPropItem(ctx, ...project(0, 11, 11), leftProp)
    else drawPlant(ctx, ...project(0, 11, 11), 0.5, flowering)
  }
}

export function drawDeskScene(
  ctx: CanvasRenderingContext2D,
  options: {
    avatar?: AvatarSpec | null
    deskProps?: readonly DeskProp[]
    t: number
    isBoss?: boolean
    pose?: PersonPose
    activity?: PersonActivity
    eyes?: PersonEyes
    phaseOffset?: number
    stationaryPod?: object
    showProjectRackGlow?: boolean
    away?: boolean
    visit?: { turn: number; greetingAge?: number; greeting?: Greeting }
    greeting?: Greeting
    drawBehindDesk?: () => void
    drawFurniture?: () => void
  }
) {
  const {
    avatar,
    deskProps,
    t,
    isBoss = false,
    pose = 'type',
    activity,
    eyes = '',
    phaseOffset = 0,
    showProjectRackGlow = false
  } = options

  const spec = normalizeAvatar(avatar, isBoss)
  const foreground: Foreground = []
  const bob = sin(t * 3 + phaseOffset) > 0.33 ? 1 : 0
  if (isBoss) {
    if (showProjectRackGlow) halo(ctx, 105 - BOSS_DESK[0], -37 - BOSS_DESK[1], 34, '#ffd18aaf')
    if (!options.drawFurniture) {
      const wall = deskProps?.find(p => p.slot === 'wall')
      if (wall) at(ctx, -23, -11, () => drawDeskPropItem(ctx, 0, 0, wall))
      solid(ctx, -5, -14, 0, 21, 37, 0, '#0e172973', null, null)
      bevel(ctx, -23, -51, 38, 50, GRAPHITE)
      bevel(ctx, -22, -50, 36, 47, LIP)
      bevel(ctx, -21, -49, 34, 45, '#542f3a')
      bevel(ctx, -18, -46, 28, 39, '#954c44')
    }
    if (!options.away) {
      if (pose === 'raise') drawPerson(ctx, ...chair, spec, t, pose, eyes, 1, 1, phaseOffset, true, activity, 'frontSide', foreground)
      else drawComputerUser(ctx, spec, ...chair, 1, true, eyes || (t % 4.6 < 0.17 ? 'blink' : 'focus'), bob, true, activity, t, pose, undefined, foreground)
    }
    options.drawBehindDesk?.()
    if (options.drawFurniture) {
      options.drawFurniture()
      if (!options.away && pose === 'type') at(ctx, 6, -1, () => drawTypingHands(ctx, spec, t))
      foreground.forEach(paint => paint())
      return
    }
    solid(ctx, -2, -11, 0, 16, 31, 10, '#51353a', '#713e32', '#372432', INK)
    for (let v = -10; v < 20; v += 2) sidePanel(ctx, 14, v, 1, 1, 8, '#92523b', true, null)
    sidePanel(ctx, 14, 3, 0, 10, 10, '#163644', true, LIP)
    at(ctx, ...project(14, 8, 9), () => {
      ctx.transform(1, -0.5, 0, 0.8, 0, 0)
      campusMark(ctx, 0, 0, LIP)
    })
    solid(ctx, -3, -13, 10, 18, 35, 2, '#9b5738', '#9b5738', '#804737', GRAPHITE)
    solid(ctx, -3, -13, 12, 18, 35, 1, '#d18952', LIP, LIP, LIP)
    const right = deskProps?.find(p => p.slot === 'desk_right')
    if (right) drawDeskPropItem(ctx, ...project(11, -4, 13), right)
    drawKeyboard(ctx, ...project(2, -1, 13))
    if (!options.away && pose !== 'raise') at(ctx, 6, -1, () => drawTypingHands(ctx, spec, t))
    drawMonitor(ctx, ...monitor, AQUA, t, deskProps?.find(p => p.slot === 'monitor'))
    foreground.forEach(paint => paint())
    const left = deskProps?.find(p => p.slot === 'desk_left')
    if (left) drawDeskPropItem(ctx, ...project(1, 17, 13), left)
    else {
      drawDeskPropItem(ctx, ...project(1, 17, 13), { kind: 'lamp', slot: 'desk_left', variant: 1 })
      solid(ctx, 3, 11, 13, 5, 6, 1, LIGHT, ALUMINUM, ALUMINUM)
      strokeC(ctx, project(4, 12, 14), project(4, 15, 14), ALUMINUM)
    }
    const floorProp = deskProps?.find(p => p.slot === 'floor')
    if (floorProp && floorProp.kind !== 'catbed') drawDeskPropItem(ctx, 104, -4, floorProp)
    if (floorProp?.kind === 'catbed') drawDeskPropItem(ctx, 84, 2, floorProp)
    at(ctx, 84, 2, () => drawCat(ctx, 0, 0, t), 0.78)
    return
  }

  if (!options.drawFurniture) {
    const wall = deskProps?.find(p => p.slot === 'wall')
    if (wall) drawDeskPropItem(ctx, 0, 0, wall)
    solid(ctx, -11, -6, 0, 9, 8, 8, '#4f6786', '#21384c', '#26394e', GRAPHITE)
  }
  const visit = !options.away && options.visit
  const seated = !options.away && !visit && (pose === 'type' || pose === 'think' || pose === 'idle')
  const clock = t + phaseOffset * 2.37
  const cycle = clock % 14
  const gesture = (start: number, duration: number) =>
    seated && !replacesBody(spec) && pose === 'idle' && !activity ? easeSmooth(Math.min(cycle - start, start + duration - cycle) * 2) : 0
  const stretch = gesture(1, 2.2)
  const yawn = gesture(5, 2.3)
  const scratch = gesture(10, 2)
  if (visit) {
    if (visit.turn < 0.65) {
      const dir = visit.turn < 0.25 ? 1 : visit.turn < 0.5 ? 0 : -1
      drawPerson(ctx, STUDIO_SEAT_X, -10, spec, t, 'idle', '', dir, 0.91, phaseOffset, false, activity, undefined, foreground)
    } else if (visit.greeting) {
      const age = (visit.greetingAge ?? -1) - EMPLOYEE_WAVE_DELAY
      const pose = age >= 0 && age < EMPLOYEE_WAVE_DURATION ? visit.greeting.pose : undefined
      drawPerson(ctx, STUDIO_SEAT_X, -9, spec, pose ? age : t, 'idle', visit.greeting.expression,
        -1, .91, 0, false, undefined, 'frontSide', foreground, pose)
    } else {
      drawGreeting(ctx, spec, STUDIO_SEAT_X, -9, clock, visit.greetingAge, false, activity, foreground)
    }
  } else if (seated && options.greeting) {
    drawPerson(ctx, STUDIO_SEAT_X, -9, spec, t, 'idle', options.greeting.expression,
      1, .91, 0, false, undefined, undefined, foreground, options.greeting.pose)
  } else if (seated) {
    const look = eyes || (stretch > 0.6 ? 'smile' : yawn > 0.5 || clock % 4.6 < 0.17 ? 'blink'
      : pose === 'idle' ? '' : 'focus')
    drawComputerUser(ctx, spec, STUDIO_SEAT_X, -9 + round(yawn - stretch * 2), 0.91, pose === 'type', look, bob, false, activity, t, pose, undefined, foreground)
  } else if (!options.away) {
    drawPerson(ctx, STUDIO_SEAT_X, -9, avatar, t, pose, eyes, 1, 0.91, phaseOffset, false, activity, undefined, foreground)
  }
  options.drawBehindDesk?.()
  if (options.drawFurniture) {
    options.drawFurniture()
    if (seated && pose === 'type') drawTypingHands(ctx, spec, clock)
    foreground.forEach(paint => paint())
    return
  }
  drawStudioDesk(ctx, deskProps, clock, phaseOffset % 2 === 1, options.stationaryPod)
  foreground.forEach(paint => paint())
  if (seated && !options.greeting) {
    if (pose === 'type') {
      drawTypingHands(ctx, spec, clock)
    } else if (pose === 'think') {
      drawDeskArm(ctx, spec, -1, -4, -10)
      drawDeskArm(ctx, spec, 1, -3 + round(sin(clock * 3)), -21 + bob)
    } else {
      drawDeskArm(ctx, spec, 1, 4 + 2 * stretch - 3 * yawn, -12 - 23 * stretch - 12 * yawn)
      drawDeskArm(ctx, spec, -1, -5 - 18 * stretch - 10 * scratch,
        -9 - 26 * stretch - (22 + 2 * sin(clock * 17)) * scratch)
    }
  }
  const floorProp = deskProps?.find(p => p.slot === 'floor')
  if (floorProp) drawDeskPropItem(ctx, 60, 7, floorProp)
}

interface MeetingSeat {
  botId: string
  facing: MeetingFacing
  avatar: AvatarSpec
  hint: string
  x: number
  y: number
  seat: number
}

// Reserve a chair while its occupant walks to the table.
export function meetingSeats(meeting: MeetingSummary) {
  return new Map(meetingTableSeats(meeting.participantIds, meeting.hostId).map(
    ({ id, campusX: x, campusY: y, seat, facing }) => [id, { x, y, seat, facing }]
  ))
}

/** A compact, content-free status for a character above the campus floor. */
export function drawPersonMark(
  ctx: CanvasRenderingContext2D, x: number, y: number, activity: PersonActivity | undefined, t: number
) {
  if (!activity || activity === 'listening') return
  const paper = activity === 'whisper' ? '#dfc4ff' : activity === 'speaking' ? LIGHT :
    activity === 'request' || activity === 'waiting' ? LIP : AQUA
  bevel(ctx, x - 8, y - 5, 17, 10, GRAPHITE)
  bevel(ctx, x - 7, y - 4, 15, 8, paper)
  rect(ctx, x - 1, y + 3, 3, 2, paper)
  if (activity === 'thinking') {
    for (let j = -1; j <= 1; j++) {
      rect(ctx, x + j * 4 - 1, y - 1 - round(sin(t * 6 - j * 1.5)), 2, 2, MOSS)
    }
  } else if (activity === 'request') {
    rect(ctx, x - 2, y, 5, 3, INK)
    rect(ctx, x - 4, y - 1, 2, 2, INK)
    for (const i of [-2, 0, 2]) rect(ctx, x + i, y - (i ? 2 : 3), 1, 4, INK)
  } else if (activity === 'submitted') {
    line(ctx, x - 4, y - 1, x - 2, y + 1, MOSS, 2)
    line(ctx, x - 2, y + 1, x + 2, y - 3, MOSS, 2)
  } else if (activity === 'waiting') {
    rect(ctx, x - 3, y - 3, 7, 1, INK)
    rect(ctx, x - 3, y + 2, 7, 1, INK)
    for (const side of [-1, 1]) line(ctx, x - 2, y + side * 2, x + 2, y - side * 2, INK)
  } else if (activity === 'writing') {
    line(ctx, x - 3, y + 1, x + 1, y - 3, INK, 2)
    rect(ctx, x - 1, y + 2, 5, 1, MOSS)
  } else {
    for (let j = -2; j <= 2; j++) {
      const h = round((3 - Math.abs(j)) * (.7 + .3 * sin(t * 15 + j)))
      rect(ctx, x + j * 2, y - h, 1, h * 2, GRAPHITE)
    }
  }
}

export function drawMeetingScene(ctx: CanvasRenderingContext2D, options: {
  meeting?: MeetingSummary
  seats: MeetingSeat[]
  t: number
  detail: boolean
  motion: boolean
  handoffAge: number
  streetView: boolean
  customShell?: boolean
  drawFurniture?: () => void
  hit: (x: number, y: number, hint: string) => void
}) {
  const { meeting, seats, t, detail, motion, handoffAge } = options
  const live = meeting?.status === 'active'
  const accent = live ? AQUA : meeting?.status === 'paused' ? '#ffd18a' : meeting ? '#c1b5ff' : '#90bdd3'
  const scene = meeting?.scene
  const scale = .67
  const now = Date.now()
  const spots = seats.map(person => ({
    x: person.x, y: person.y, person,
    activity: meeting && meetingActivity(meeting, person.botId, now),
    focused: scene?.focusId === person.botId
  })).sort((a, b) => a.y - b.y)
  const pulse = motion ? (1 + sin(t * 4)) / 2 : 0.5

  if (meeting || !options.customShell) {
    ctx.save()
    if (options.streetView) {
      ctx.translate(-29, -2)
      ctx.scale(.69, .69)
    }
    // The live projection and meeting status also work on a custom backdrop.
    if (!options.customShell) {
      if (meeting) halo(ctx, 0, -53, 44, accent + '44')
      bevel(ctx, -33, -67, 66, 24, GRAPHITE)
      bevel(ctx, -32, -66, 64, 22, accent)
      bevel(ctx, -31, -65, 62, 20, '#112b43')
    }
    if (meeting && detail) {
      ctx.save()
      ctx.fillStyle = '#e1ffff'
      ctx.font = 'bold 6px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      let title = scene?.projection || scene?.whiteboard || meeting.topic
      if (ctx.measureText(title).width > 56) {
        const chars = Array.from(title).slice(0, 18)
        while (chars.length && ctx.measureText(chars.join('') + '…').width > 56) chars.pop()
        title = chars.join('') + '…'
      }
      if (ctx.getTransform().a < 0) ctx.scale(-1, 1)
      if (options.customShell) {
        ctx.strokeStyle = '#112b43'
        ctx.lineWidth = 1.5
        ctx.strokeText(title, 0, -59)
      }
      ctx.fillText(title, 0, -59)
      ctx.restore()
    } else if (meeting) {
      rect(ctx, -20, -61, 26, 2, accent)
      rect(ctx, 9, -61, 10, 2, '#5b94ad')
    } else {
      campusMark(ctx, 0, -60, accent)
    }
    if (live) {
      for (let i = -8; i <= 8; i++) {
        const h = 1 + round(2 * (1 + sin(i * 2.2 + t * 5)) * (1 - Math.abs(i) / 12))
        rect(ctx, i * 3 - 1, -50 - floor(h / 2), 2, h, i % 3 ? accent : '#50a8c2')
      }
    } else if (meeting) {
      if (meeting.status === 'paused') {
        rect(ctx, -3, -53, 2, 5, accent)
        rect(ctx, 1, -53, 2, 5, accent)
      } else {
        line(ctx, -4, -51, -1, -48, accent)
        line(ctx, -1, -48, 4, -53, accent)
      }
    }
    ctx.restore()
  }
  const foreground: Foreground = []
  const beforeTable = (p: typeof spots[number]) => p.y < 0
  const occupant = (spot: typeof spots[number]) => {
    const { person, x, y, activity, focused } = spot
    const phase = x * 0.13 + y
    const body = scene?.people?.[person.botId]
    const target = meeting && focusOnBoss(meeting, person.botId) ? BOSS_ID :
      body?.lookAt ?? (activity === 'listening' ? meeting?.speech?.ids[0] : scene?.focusId)
    const look = target && target !== person.botId ? spots.find(s => s.person.botId === target)?.x : undefined
    const radius = round(scale * 15)
    const primary = activity === 'speaking' || focused
    if (primary) {
      halo(ctx, x, y - 8, radius * 2 + 5 * pulse, '#7bffec9e')
      oval(ctx, x, y, radius + 2, 4, accent)
    }
    oval(ctx, x, y, radius, 3, person.seat === 0 ? '#e9b573' : '#29334c')
    drawMeetingPerson(ctx, x, y, person.avatar, motion ? t : 0, body, person.facing,
      Math.sign((look ?? 0) - x), scale, phase, activity, beforeTable(spot) ? foreground : undefined)
    options.hit(x, y - 21 * scale, person.hint)
  }
  const emptyChairs = (behind: boolean) => {
    if (options.drawFurniture) return
    for (const { campusX: x, campusY: y, facing } of meetingChairs) {
      if ((y < 0) !== behind || seats.some(seat => seat.x === x && seat.y === y)) continue
      at(ctx, x, y, () => {
        if (facing.mirror) ctx.scale(-1, 1)
        meetingChair(ctx, facing.view, false)
        meetingChair(ctx, facing.view, true)
      }, scale)
    }
  }
  emptyChairs(true)
  spots.filter(beforeTable).forEach(occupant)

  if (!options.drawFurniture) {
    const width = 54
    oval(ctx, 0, 6, width, 19, '#11263c77')
    oval(ctx, 0, 4, width, 18, '#291f30')
    oval(ctx, 0, 2, width, 18, '#663842')
    oval(ctx, 0, -1, width, 18, '#bf7853')
    oval(ctx, 0, -3, width, 18, '#422338')
    oval(ctx, 0, -3, width - 1, 17, '#eebc72')
    oval(ctx, 0, -3, width - 3, 16, '#89523d')
    oval(ctx, 0, -3, width - 5, 15, '#bd975a')
    oval(ctx, 0, -3, width - 6, 14, '#175152')
    oval(ctx, 0, -3, 13, 7, '#ddb575')
    oval(ctx, 0, -3, 12, 6, '#143443')
    campusMark(ctx, 0, -8, accent)
    for (const x of [-33, 33]) star(ctx, x, -3, '#f2c282', 2)
    if (!meeting) {
      for (const x of [-22, 0, 22]) rect(ctx, x - 4, -11, 9, 5, LIGHT)
    }
  } else options.drawFurniture()
  if (meeting && motion && handoffAge >= 0 && handoffAge < 1.5) {
    const from = spots.find(p => p.person.botId === meeting.lastSpeakerId)
    for (const [i, id] of (meeting.lastMentions ?? []).entries()) {
      const to = spots.find(p => p.person.botId === id)
      if (!to) continue
      const progress = (handoffAge - i * 0.06) / 0.85
      if (progress < 0 || progress > 1) continue
      const x = ((from?.x ?? 0) * (1 - progress) + to.x * progress) * 0.67
      const y = ((from?.y ?? 0) * (1 - progress) + to.y * progress) * 0.38 - 7
      halo(ctx, x, y, 9, '#88ffffdd')
      star(ctx, x, y, '#fffecb', 2)
    }
  }
  foreground.forEach(paint => paint())
  emptyChairs(false)
  spots.filter(p => !beforeTable(p)).forEach(occupant)
  if (!options.customShell) for (const side of [false, true]) {
    // Lower the near railing at occupied tables so it does not cross faces.
    const height = meeting ? 4 : 14
    sidePanel(ctx, side ? 24 : -23, side ? -23 : 24, 0, 47, height, '#90dfff22', side, accent + 'bb')
    for (const i of [-12, 0, 12]) {
      const x = side ? 24 : i
      const y = side ? i : 24
      strokeC(ctx, project(x, y), project(x, y, height), '#b2faff88')
    }
  }
  for (const { x, y, activity } of spots) {
    drawPersonMark(ctx, x, y - round(42 * scale) - 5, activity, motion ? t : 0)
  }
}

// Paint only the upper face, before the fixtures and people standing on it.
function drawExposedSurface(
  ctx: CanvasRenderingContext2D, u: number, v: number, z: number, w: number, d: number,
  light: CampusLight, t: number, seed = 0
) {
  const { rain, snow } = light
  if (!rain && !snow) return
  const wet = light.paint?.rain
  const frost = light.paint?.snow
  const alpha = ctx.globalAlpha
  const rand = createRng(1 + Math.abs(u * 331 + v * 151 + z * 23 + seed))
  ctx.save()
  if (rain && wet?.coverage !== 0) {
    const coverage = alpha * (wet?.coverage ?? 1)
    ctx.globalAlpha = (0.19 + 0.34 * rain) * coverage
    solid(ctx, u, v, z, w, d, 0, wet?.surface ?? '#16395a', null, null, wet?.reflection ?? '#9cdffd')
    for (let i = 0; i < Math.ceil(w * d / 68); i++) {
      const [x, y] = project(u + 1 + rand(w - 2), v + 1 + rand(d - 2), z)
      const phase = (t * 1.6 + rand(100) / 100) % 1
      const len = Math.min(2 + rand(7), w, d)
      ctx.globalAlpha = (0.28 + rain * 0.33) * (0.7 + 0.3 * cos(phase * 2 * PI)) * coverage
      rect(ctx, x - len / 2, y, len, 1, wet?.reflection ?? (i % 3 ? '#94e3ff' : '#ffe6a7'))
      if (phase > 0.12 + 0.32 * rain) continue
      ctx.globalAlpha = 0.8 * coverage
      const r = 1 + floor(phase * 7)
      dot(ctx, x - r, y - 1, wet?.splash ?? '#c8f4ff')
      dot(ctx, x + r, y - 1, wet?.splash ?? '#c8f4ff')
      if (r < 3) dot(ctx, x, y - 2, wet?.splash ?? '#e7fcff')
    }
  }
  if (snow && frost?.coverage !== 0) {
    const coverage = alpha * (frost?.coverage ?? 1)
    ctx.globalAlpha = (0.23 + 0.42 * snow) * coverage
    solid(ctx, u, v, z, w, d, 0, frost?.surface ?? '#cedff4', null, null, frost?.reflection ?? '#f6ffff')
    ctx.globalAlpha = 0.88 * coverage
    for (let i = 0; i < Math.ceil(w * d * snow / 22); i++) {
      const [x, y] = project(u + 1 + rand(w - 2), v + 1 + rand(d - 2), z)
      rect(ctx, x - 1, y, 2 + rand(3), 1, frost?.splash ?? '#f1faff')
    }
  }
  ctx.restore()
}

export function drawBridge(ctx: CanvasRenderingContext2D, x: number, y: number, dir: 0 | 1, light: CampusLight, t: number, color?: string, length = 28) {
  at(ctx, x, y, () => {
    solid(
      ctx,
      dir ? -length / 2 : -6,
      dir ? -6 : -length / 2,
      -8,
      dir ? length : 12,
      dir ? 12 : length,
      8,
      color ?? '#38526a',
      '#1b3046',
      '#203348',
      GRAPHITE
    )
    for (let i = -4; i <= 4; i += 4) {
      if (dir) solid(ctx, i, -6, 0, 1, 12, 0, '#6288ad', null, null)
      else solid(ctx, -6, i, 0, 12, 1, 0, '#6288ad', null, null)
    }
    drawExposedSurface(ctx, dir ? -length / 2 : -6, dir ? -6 : -length / 2, 0, dir ? length : 12, dir ? 12 : length, light, t, x * 29 + y)
  })
}

// Aisles between the floating pods link each studio threshold to the entrance.
export function drawAisle(ctx: CanvasRenderingContext2D, u: number, v: number, w: number, d: number, light: CampusLight, t: number, color?: string) {
  const mainWalk = w > d && v + d / 2 === GATE.v
  solid(ctx, u, v, -6, w, d, 6, color ?? (mainWalk ? '#466980' : '#334c64'), '#1b3046', '#203348', GRAPHITE)
  if (mainWalk && !color) {
    for (let x = u; x < u + w - 5; x += 7) {
      for (const edge of [v, v + d - 1]) solid(ctx, x + 1, edge, 0, 4, 1, 0, '#81e5dc', null, null)
    }
    for (let x = GATE_JUNCTION[0] + 15; x < u + w - 4; x += 74) {
      if (x < u + 4) continue
      for (const tip of [x, x + 3]) {
        for (const side of [-4, 4]) strokeC(ctx, project(tip - 3, GATE.v + side), project(tip, GATE.v), '#bcf4ec', 2)
      }
    }
  }
  for (const offset of [1, Math.min(w, d) - 1]) {
    const a = w > d ? project(u, v + offset) : project(u + offset, v)
    const b = w > d ? project(u + w, v + offset) : project(u + offset, v + d)
    strokeC(ctx, a, b, color ? '#ffffff40' : '#608495')
  }
  drawExposedSurface(ctx, u, v, 0, w, d, light, t)
}

// The light strips turn into the side aisles only where a branch continues.
export function drawWalkJunction(ctx: CanvasRenderingContext2D, u: number, end: number) {
  const v = GATE.v
  const through = end > v
  solid(ctx, u - 5, v - 13, 0, 10, through ? 26 : 20, 0, '#517486', null, null)
  for (const side of [-1, 1]) {
    if (side > 0 && !through) continue
    for (const offset of [6, 12, 18]) {
      for (const x of [u - 4, u + 4]) strokeC(ctx, project(x, v + side * offset),
        project(x, v + side * (offset + 4)), '#8bd8d3', 2)
    }
  }
  solid(ctx, u - 3, v - 3, 0, 6, 6, 0, '#385668', null, null, '#a7fff2')
  solid(ctx, u - 1, v - 1, 0, 2, 2, 0, LIGHT, null, null)
}

function doorPanelWidth(amount: number) {
  return 6 - round(5 * amount)
}

export function drawOpenDoor(ctx: CanvasRenderingContext2D, amount: number) {
  // Cover the closed inset of the cached room. The two panels slide into the jambs.
  sidePanel(ctx, -20, 5, 0, 13, 28, '#0b162a', true, AQUA)
  const width = doorPanelWidth(amount)
  for (const left of [true, false]) {
    const start = left ? 5 : 18 - width
    sidePanel(ctx, -20, start, 0, width, 26, '#36536a', true)
    sidePanel(ctx, -20, left ? start + width - 1 : start, 1, 1, 24, AQUA, true, null)
  }
  sidePanel(ctx, -20, 5, 26, 13, 2, LIGHT, true, null)
  halo(ctx, -63, -9, 19, '#7effed60')
  strokeC(ctx, project(-20, 5), project(-20, 18), AQUA, 2)
}

// From the aisle, only the part above the wall or inside the sliding doorway
// is visible. Clip the near wall up to the moving left jamb.
export function clipStudioEntrance(ctx: CanvasRenderingContext2D, amount: number) {
  const [x] = project(-20, 18 - doorPanelWidth(amount))
  ctx.beginPath()
  ctx.rect(-132, -100, 164, 130)
  ctx.moveTo(-96, -36)
  ctx.lineTo(x, -84 - x / 2)
  ctx.lineTo(x, 30)
  ctx.lineTo(-96, 30)
  ctx.closePath()
  ctx.clip('evenodd')
}

export function drawThoughtMark(ctx: CanvasRenderingContext2D, t: number) {
  at(ctx, 2, -64 + round(sin(t * 3)), () => {
    halo(ctx, 0, 0, 22, '#73ffdf66')
    bevel(ctx, -14, -8, 28, 16, GRAPHITE)
    bevel(ctx, -13, -7, 26, 14, '#cefff1')
    rect(ctx, -8, 8, 4, 3, '#cefff1')
    rect(ctx, -11, 12, 2, 2, '#cefff1')
    for (let i = -1; i <= 1; i++) {
      rect(ctx, i * 7 - 2, -2 - round(1.5 * sin(t * 6 - i * 1.4)), 4, 4, '#15655d')
    }
  })
}

// One sliding door, aligned with the aisle and the gap in the railing.
export function drawOfficeSteps(ctx: CanvasRenderingContext2D, open: number, light: CampusLight, t: number) {
  const left = OFFICE_AISLE_U - doorHalfWidth
  const right = OFFICE_AISLE_U + doorHalfWidth
  const span = right - left
  for (let i = 0; i < 6; i++) {
    solid(ctx, left, 31 + i * 2, -i - 4, span, 2, 4,
      i % 2 === 0 ? '#c68a5c' : '#b97854', '#5b3b3b', '#533747', '#633e3a')
    strokeC(ctx, project(left, 33 + i * 2, -i), project(right, 33 + i * 2, -i), '#ffe29a')
    drawExposedSurface(ctx, left, 31 + i * 2, -i, span, 2, light, t, -31)
  }
  for (const u of [left, right]) solid(ctx, u - 1, 30, 0, 2, 2, 27, LIP, '#8b5940', '#563739', GRAPHITE)
  const width = Math.round(span * (1 - open))
  if (width) sidePanel(ctx, left, 31, 0, width, 25, '#45849470', false, '#a8e2de')
  solid(ctx, left - 1, 30, 26, span + 2, 2, 2, LIP, '#ad7446', '#704637', GRAPHITE)
  if (open > 0) halo(ctx, ...OFFICE_DOOR, 24 * open, '#ffe28d99')
}

export function drawOfficeSofa(ctx: CanvasRenderingContext2D, drawOccupants: () => void) {
  // Oak base and a continuous upholstered back along the front-right railing.
  solid(ctx, 15, -34, 0, 16, 64, 1, '#08182a72', null, null)
  solid(ctx, 16, -34, 1, 14, 64, 3, '#935c42', '#754737', '#5b3636', INK)
  for (const v of SOFA_SEATS) {
    solid(ctx, 16, v - 6, 4, 11, 12, 3, '#599f9e', '#2e5969', '#326776', '#1b4052')
    strokeC(ctx, project(16, v - 5, 7), project(16, v + 5, 7), '#93d3b9')
  }
  const armrest = (v: number) => solid(ctx, 16, v, 4, 13, 2, 7, '#e9b46c', '#94533d', '#784034', GRAPHITE)
  armrest(-34)
  // The seated visitors face into the office, behind the near backrest.
  drawOccupants()
  solid(ctx, 27, -34, 4, 3, 64, 10, '#63b3ac', '#254a61', '#285367', GRAPHITE)
  for (const v of SOFA_SEATS) {
    solid(ctx, 26, v - 6, 6, 3, 12, 9, '#63b3ac', '#254c5b', '#367383', '#173449')
    strokeC(ctx, project(29, v - 5, 14), project(29, v + 5, 14), '#93d3b9')
  }
  armrest(28)
}

export const LOW_POWER_PERCENT = 20

export interface PowerCell {
  id: string
  color: string
  levels: number[]
}

interface DeckArt {
  shell?: () => void
  back?: () => void
}

// Each battery has two visible faces, so independent pools can light up separately.
export function drawPowerStation(ctx: CanvasRenderingContext2D, cells: PowerCell[], t: number, light: CampusLight,
  custom?: DeckArt & { cell?: (cell: PowerCell) => void }) {
  if (custom?.shell) custom.shell()
  else {
    halo(ctx, 0, -8, 64, '#5effce47')
    solid(ctx, -21, -21, -12, 42, 42, 9, '#4b899d', '#2b5064', '#152c46', GRAPHITE)
    solid(ctx, -21, -21, -6, 42, 42, 3, '#68f6da', '#51bcae', '#3d9f9a')
    solid(ctx, -21, -21, -3, 42, 42, 3, '#215469', '#698a99', '#496b7b', AQUA)
    solid(ctx, -18, -18, 0, 36, 36, 1, '#245463', '#215469', '#215469', '#5ab7ac')
    drawExposedSurface(ctx, -18, -18, 1, 36, 36, light, t)
  }
  custom?.back?.()

  const n = cells.length
  const size = Math.ceil(Math.sqrt(n))
  // Keep the middle clear for the designer's focal point. Align the outer
  // cells with the two side labels and stagger the pairs at the front and back.
  const aroundCore = custom?.cell && n >= 3 && n <= 6
  const slots = aroundCore ? [[-12, 12], [-10, 2], [12, -12], [5, 13], [13, 5], [2, -10]]
    : n === 1 ? [[0, 0]] : n === 2 ? [[-11, 11], [11, -11]]
    : [[-12, 12], [-12, -12], [12, -12], [12, 12], [0, 0]]
  if (!aroundCore && n > 5) {
    // Keep the four labelled corners stable as new engines fill the interior.
    for (let v = 0; v < size; v++) for (let u = 0; u < size; u++) {
      if ((u === 0 || u === size - 1) && (v === 0 || v === size - 1)) continue
      if (u * 2 === size - 1 && v * 2 === size - 1) continue
      slots.push([(u / (size - 1) - .5) * 24, (v / (size - 1) - .5) * 24])
    }
  }
  const side = Math.min(1, 2.4 / size)
  const positions = cells.map((cell, i) => {
    const [u, v] = slots[i]
    const [x, y] = project(u, v, 1)
    return { x, y, cell }
  })
  for (const { x, y, cell } of positions.sort((a, b) => a.y - b.y)) {
    at(ctx, x, y, () => {
      if (custom?.cell) return custom.cell(cell)
      const { levels, color } = cell
      const lit = levels.some(level => level > 0)
      const cap = !lit ? '#879bb5' : levels.some(level => level < LOW_POWER_PERCENT) ? '#ff9e51' : color
      solid(ctx, -6, -6, 0, 12, 12, 3, '#5d7d9a', '#3a596e', '#132438', GRAPHITE)
      solid(ctx, -5, -5, 3, 10, 10, 1, '#2d415e', null, null, cap)
      for (let j = 0; j < 5; j++) {
        const band = (level: number, dim: string) => {
          if (!level || j >= Math.ceil(level / 20)) return dim
          return level < LOW_POWER_PERCENT ? '#ff9e51' : color
        }
        // More than two pools use a status light only. The board shows each real window.
        const [left, right = left] = levels.length <= 2 ? levels : []
        solid(ctx, -4, -4, 4 + j * 4, 8, 8, 4, '#36536a',
          band(left, '#29455d'), band(right, '#172d46') + 'cc', GRAPHITE)
      }
      solid(ctx, -5, -5, 24, 10, 10, 2, '#476986', '#3c516d', '#284158', GRAPHITE)
      solid(ctx, -3, -3, 26, 6, 6, 1, cap, null, null, cap)
      if (lit) halo(ctx, 0, -27, 16, cap + '60')
      line(ctx, -3, -27, 3, -27, GRAPHITE)
      if (lit) line(ctx, 0, -28, 0, -26, GRAPHITE)
    }, side)
  }
  if (!custom?.shell) drawRobot(ctx, -21, 22, '#3da7ff', t, .7, 1)
}


function drawGateRoad(ctx: CanvasRenderingContext2D, t: number, checkInAlpha: number, customApproach?: boolean,
  weather?: CampusLight) {
  if (checkInAlpha) {
    ctx.save()
    ctx.globalAlpha *= checkInAlpha
    solid(ctx, -96, -11, -7, 54, 22, 7, '#345065', '#21384b', '#192e44', GRAPHITE)
    for (const v of [-10, 9]) solid(ctx, -96, v, 0, 54, 1, 0, '#879ca6', null, null)
    if (weather) drawExposedSurface(ctx, -96, -11, 0, 54, 22, weather, t)
    ctx.restore()
  }

  // The street runs parallel to the property line, across the pedestrian approach.
  solid(ctx, -42, -37, -8, 20, 74, 8, '#263b52', '#172b42', '#1e3449', GRAPHITE)
  for (const u of [-41, -24]) solid(ctx, u, -37, 0, 1, 74, 0, '#8e99a0', null, null)
  for (let v = -10; v < 11; v += 4) solid(ctx, -39, v, 0, 14, 2, 0, '#b0c8cc', null, null)
  for (const v of [-34, -21, 13, 26]) solid(ctx, -32, v, 0, 1, 8, 0, '#ffbc6d', null, null)
  if (weather) drawExposedSurface(ctx, -42, -37, 0, 20, 74, weather, t)

  solid(ctx, -22, -27, -9, 40, 54, 9, '#60768a', '#2f495b', '#243c50', GRAPHITE)
  for (const v of [-26, 13]) {
    solid(ctx, -21, v, 0, 38, 13, 0, '#455e70', null, null)
    solid(ctx, -21, v, 0, 1, 13, 0, '#eec17b', null, null)
  }
  for (let u = -22; u < 18; u += 8) solid(ctx, u, -12, 0, 7.5, 24, 0, '#375369', null, null)
  if (weather) drawExposedSurface(ctx, -22, -27, 0, 40, 54, weather, t)

  // The public street and badge platform stay at the gate. The inner path can use campus paving.
  if (customApproach) return
  const end = GATE_JUNCTION[0] - GATE.u - 5
  solid(ctx, 18, -9, -8, end - 18, 18, 8, '#304b61', '#1d344a', '#13283e', GRAPHITE)
  for (let u = 18; u < end; u += 7) {
    solid(ctx, u, -8, 0, Math.min(end - u, 6.5), 16, 0, u % 2 ? '#405f75' : '#47667a', null, null)
    if (end - u < 5) break
    for (const v of [-9, 8]) {
      solid(ctx, u + 1, v, 0, 4, 1, 0, floor(t * 5 - u / 7) % 4 === 0 ? LIGHT : '#81e5dc', null, null)
    }
  }
  for (const u of [34, 37]) {
    for (const v of [-4, 4]) strokeC(ctx, project(u - 3, v), project(u, 0), '#96cccf', 2)
  }
  if (weather) drawExposedSurface(ctx, 18, -9, 0, end - 18, 18, weather, t)
}

function drawGatePost(ctx: CanvasRenderingContext2D, u: number) {
  solid(ctx, u - 5, -5, 0, 10, 10, 7, '#a3a9a5', '#526275', '#30495a', GRAPHITE)
  solid(ctx, u - 4, -4, 7, 8, 8, 3, '#ffd58e', '#d08b52', '#89503b')
  solid(ctx, u - 4, -4, 10, 8, 8, 41, '#426377', '#315568', '#183748', GRAPHITE)
  sidePanel(ctx, u - 2, 4, 12, 4, 37, '#193b4b')
  sidePanel(ctx, u - 1, 4, 14, 2, 33, '#7fe4d4', false, null)
  solid(ctx, u - 4, -4, 51, 8, 8, 2, '#ffd58e', '#d08b52', '#89503b')
  solid(ctx, u - 5, -5, 53, 10, 10, 4, '#efc28a', '#577585', '#354659', GRAPHITE)
  const [x, y] = project(u, 6, 41)
  box(ctx, x - 4, y - 6, 9, 13, '#ea9642', GRAPHITE, '#ffdb7f')
  rect(ctx, x - 2, y - 4, 5, 9, LIGHT)
  halo(ctx, x, y, 19, '#ffba577a')
  drawPlant(ctx, ...project(u < 0 ? -21 : 21, 13), .65, true)
}

function drawGateLintel(ctx: CanvasRenderingContext2D) {
  solid(ctx, -22, -5, 56, 44, 10, 8, '#438381', '#174352', '#113045', GRAPHITE)
  solid(ctx, -24, -7, 64, 48, 14, 2, '#ffdc93', '#e69a52', '#935637', GRAPHITE)
  solid(ctx, -23, -6, 66, 46, 12, 3, '#47988e', '#256961', '#21465b', GRAPHITE)
  solid(ctx, -21, -3, 69, 42, 6, 2, '#69b5aa', '#286767', '#1c4b51')
  for (const u of [-19, 5]) strokeC(ctx, project(u, 5, 60), project(u + 14, 5, 60), '#ffdb84', 2)
  at(ctx, ...project(0, 6, 62), () => {
    bevel(ctx, -10, -10, 21, 20, GRAPHITE)
    bevel(ctx, -9, -9, 19, 18, '#ffd286')
    bevel(ctx, -8, -8, 17, 16, '#123d4b')
    campusMark(ctx, 0, -5, AQUA)
  })
}

export function drawCheckInGate(ctx: CanvasRenderingContext2D, t: number, open: number, checkInAlpha: number,
  stamp: { name: string; late: boolean; age: number } | undefined,
  layers: { shell?: () => void; front?: () => void; passing: () => void; customApproach?: boolean; weather?: CampusLight }) {
  const led = stamp?.late ? '#ffb352' : stamp ? '#69ffc3' : AQUA
  const flash = stamp ? 1 - easeSmooth(stamp.age / 0.34) : 0
  drawGateRoad(ctx, t, checkInAlpha, layers.customApproach, layers.weather)
  // Mirroring the frame swaps the two isometric axes. Preserve existing
  // gate artwork in its own coordinates and keep people and text upright.
  ctx.save()
  ctx.scale(-1, 1)
  solid(ctx, -13, -8, 0, 26, 15, 0, '#216168', null, null, led)
  for (const v of [-6, 5]) strokeC(ctx, project(-11, v), project(11, v), led)
  if (layers.shell) layers.shell()
  else drawGatePost(ctx, -17)

  ctx.restore()
  layers.passing()
  ctx.save()
  ctx.scale(-1, 1)
  // Retract both leaves into the posts while the lane is in use.
  const width = round(13 * (1 - open))
  if (width) {
    for (const u of [-13, 13 - width]) {
      sidePanel(ctx, u, 0, 2, width, 20, '#1a4154cf')
      for (let i = 1; i < width; i += 3) sidePanel(ctx, u + i, 0, 4, 1, 16, '#5e919b', false, null)
      for (const z of [4, 21]) strokeC(ctx, project(u, 0, z), project(u + width, 0, z), '#ebc080', 2)
    }
  }
  if (!layers.shell) {
    drawGatePost(ctx, 17)
    drawGateLintel(ctx)
  }
  layers.front?.()
  ctx.restore()
  // The reader stays to the right of the arriving employee's raised hand.
  solid(ctx, 1, -12, 0, 8, 7, 3, '#618095', '#29405b', '#20324b', GRAPHITE)
  solid(ctx, 2, -11, 3, 6, 5, 10, ALUMINUM, '#3c647b', '#21394b', GRAPHITE)
  solid(ctx, 1, -12, 13, 8, 7, 5, '#99b9bb', '#486e81', '#304862', GRAPHITE)
  box(ctx, 16, -24, 17, 17, '#1a3142', GRAPHITE, '#97cddb')
  box(ctx, 18, -21, 13, 10, '#135656', led)
  rect(ctx, 20, -17 + round(2 * sin(t * 8)), 9, 2, led)
  if (!checkInAlpha) return
  ctx.save()
  ctx.globalAlpha *= checkInAlpha
  halo(ctx, 0, -56, 50 + 16 * flash, stamp?.late ? '#ff843a49' : '#59efda48')
  bevel(ctx, -47, -81, 94, 26, GRAPHITE)
  bevel(ctx, -46, -80, 92, 23, '#508297')
  bevel(ctx, -45, -80, 90, 22, led)
  bevel(ctx, -44, -79, 88, 20, stamp ? '#113541' : '#102738')
  ctx.translate(0, -4)
  if (stamp) {
    line(ctx, -37, -65, -34, -62, led, 2)
    line(ctx, -34, -62, -28, -69, led, 2)
  } else campusMark(ctx, -32, -70, led)
  ctx.font = 'bold 10px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = stamp ? led : LIGHT
  ctx.fillText(stamp ? stamp.name + '  ' + tr(stamp.late ? 'campus.late' : 'campus.checkedIn') : tr('campus.checkIn'), 7, -64, 64)
  ctx.restore()
  if (flash) {
    halo(ctx, 24, -17, 12 + 14 * flash, led + 'a0')
    star(ctx, 33, -26 - round(5 * (1 - flash)), LIGHT, 3)
    star(ctx, -45, -72, LIGHT, 2)
  }
}

export function receptionAvatar(avatar: AvatarSpec | null = null): AvatarSpec {
  const raw = avatar ?? DEFAULT_SECRETARY_AVATAR
  return {
    ...raw,
    hair: { ...raw.hair, color: raw.hair.color === 'ink' ? 'teal' : raw.hair.color },
    accessory: raw.accessory === 'badge' || raw.accessory === null ? 'glasses' : raw.accessory
  }
}

export function drawOfficePartition(ctx: CanvasRenderingContext2D) {
  // A frosted screen separates the two desks, leaving the central aisle open.
  solid(ctx, -46, 8, 0, 42, 1, 4, LIP, '#92533d', '#6f3e32', GRAPHITE)
  for (let u = -46; u < -4; u += 14) {
    sidePanel(ctx, u, 8, 4, 14, 14, '#80cdd28c', false, '#346173')
    sidePanel(ctx, u + 1, 8, 6, 12, 3, '#bff8e98a', false, null)
    strokeC(ctx, project(u + 3, 8, 12), project(u + 6, 8, 16), '#dffffdc0')
  }
  for (let u = -46; u <= -4; u += 14) solid(ctx, u, 8, 4, 1, 1, 15, LIP, '#694139', '#ae714a', GRAPHITE)
  solid(ctx, -46, 8, 18, 43, 1, 1, '#ffd599', '#8f593e', '#734137', GRAPHITE)

  drawPlant(ctx, ...project(-40, 21), .81, true)
}

export function drawSecretaryDesk(
  ctx: CanvasRenderingContext2D, t: number, avatar: AvatarSpec, busy: boolean,
  away: boolean, drawBehindDesk?: () => void, drawFurniture?: () => void, greeting?: Greeting
) {
  const [sx, sy] = SECRETARY_SEAT
  if (!drawFurniture) {
    bevel(ctx, sx - 14, sy - 30, 28, 32, GRAPHITE)
    bevel(ctx, sx - 13, sy - 29, 26, 30, '#377577')
  }
  const spec = receptionAvatar(avatar)
  const foreground: Foreground = []
  if (away) drawBehindDesk?.()
  else if (greeting) {
    drawPerson(ctx, sx, sy, spec, t, 'idle', greeting.expression, 1, .91, 0, false, undefined, undefined, foreground, greeting.pose)
  }
  else {
    const bob = sin(t * 3 + 10) > 0.33 ? 1 : 0
    drawComputerUser(ctx, spec, sx, sy, .91, true, t % 4.6 < .17 ? 'blink' : '', bob, false, undefined, t, busy ? 'type' : 'idle', undefined, foreground)
    if (!replacesBody(spec)) {
      rect(ctx, sx - 5, sy - 27 + bob, 4, 2, BRASS)
      star(ctx, sx - 7, sy - 25 + bob, BRASS, 2)
    }
  }
  if (drawFurniture) {
    drawFurniture()
    if (!away && !greeting) at(ctx, SECRETARY_DESK[0] - 4, SECRETARY_DESK[1] - 1, () => drawTypingHands(ctx, spec, t + 10), .85)
  } else at(ctx, ...SECRETARY_DESK, () => {
    solid(ctx, -2, -6, 0, 13, 12, 9, '#fff7d4', '#327071', '#154657', GRAPHITE)
    solid(ctx, -3, -7, 9, 15, 14, 2, '#ffe3ac', '#c6814c', '#95533d', GRAPHITE)
    sidePanel(ctx, 11, -5, 5, 10, 1, '#a5ffe8', true, null)
    drawKeyboard(ctx, ...project(0, 0, 11))
    if (!away && !greeting) at(ctx, -4, -1, () => drawTypingHands(ctx, spec, t + 10), .85)
    at(ctx, ...project(7, -2, 11), () => drawMonitor(ctx, 0, 0, AQUA, t), .74)
    solid(ctx, 5, 2, 11, 5, 4, 1, LIGHT, '#dfa86e', '#95633f', GRAPHITE)
  })
  foreground.forEach(paint => paint())
  if (busy && !away) {
    const y = sy - 45 + round(2 * sin(t * 5))
    bevel(ctx, sx - 11, y, 22, 11, GRAPHITE)
    bevel(ctx, sx - 10, y + 1, 20, 9, BRASS)
    for (let j = -1; j <= 1; j++) rect(ctx, sx - 1 + j * 5, y + 5 - round(sin(t * 5 - j)), 2, 2, GRAPHITE)
  }
}

// ─── Crisp Inline SVG Icons & Pixel React Components ──────────────────────

const icons = {
  chat: MessageSquare, folder: FolderOpen, crew: UsersRound, tasks: ClipboardCheck,
  send: Send, map: Layers, terminal: Terminal, branch: GitBranch, play: Play, pause: Pause,
  check: Check, crown: Crown, meeting: MessagesSquare, projects: Folder, settings: Settings,
  plus: Plus, undo: Undo2, book: BookOpen, palette: Palette, refresh: RefreshCw,
  external: ExternalLink, trash: Trash2, expand: Maximize2, collapse: Minimize2
}

export type IIParkIconName = keyof typeof icons

export function IIParkIcon({ name, className }: { name: IIParkIconName; className?: string }) {
  return createElement(icons[name], { className: className ? `icon ${className}` : 'icon', 'aria-hidden': true })
}

export function BotMark({ className, color }: { className?: string; color?: string }) {
  return createElement(Bot, { className: className ? `bot-mark ${className}` : 'bot-mark', color, 'aria-hidden': true })
}

// Shared rAF-aligned animation ticker for all mounted avatars and portraits.
// Gated by document.hidden and optional IntersectionObserver element visibility
// so off-screen or hidden canvases consume zero timers or wakeups.
interface AvatarClockSubscription {
  paint: (seconds: number) => void
  interval: number
  started: number
  lastPaint: number
  visible: boolean
  target?: Element | null
}

const avatarClockSubs = new Set<AvatarClockSubscription>()
const avatarTargetSubs = new Map<Element, Set<AvatarClockSubscription>>()
let avatarClockRaf = 0
let avatarClockTimer = 0
let avatarClockListening = false
let avatarObserver: IntersectionObserver | undefined

function stopAvatarClockLoop() {
  if (avatarClockRaf) {
    cancelAnimationFrame(avatarClockRaf)
    avatarClockRaf = 0
  }
  if (avatarClockTimer) {
    window.clearTimeout(avatarClockTimer)
    avatarClockTimer = 0
  }
}

function hasVisibleAvatarSub() {
  for (const sub of avatarClockSubs) {
    if (sub.visible) return true
  }
  return false
}

function scheduleAvatarClock(delayMs = 0) {
  if (typeof document === 'undefined' || document.hidden || !hasVisibleAvatarSub()) {
    stopAvatarClockLoop()
    return
  }
  if (avatarClockRaf || avatarClockTimer) return
  if (delayMs > 20) {
    avatarClockTimer = window.setTimeout(() => {
      avatarClockTimer = 0
      if (!document.hidden && hasVisibleAvatarSub() && !avatarClockRaf) {
        avatarClockRaf = requestAnimationFrame(tickAvatarClock)
      }
    }, Math.max(0, Math.floor(delayMs - 8)))
  } else {
    avatarClockRaf = requestAnimationFrame(tickAvatarClock)
  }
}

function tickAvatarClock(now: number) {
  avatarClockRaf = 0
  if (typeof document !== 'undefined' && document.hidden) return
  let minWait = Infinity
  for (const sub of [...avatarClockSubs]) {
    if (!avatarClockSubs.has(sub) || !sub.visible) continue
    const elapsed = now - sub.lastPaint
    if (elapsed + 1 >= sub.interval) {
      sub.lastPaint = now
      sub.paint((now - sub.started) / 1000)
      if (sub.interval < minWait) minWait = sub.interval
    } else {
      const wait = sub.interval - elapsed
      if (wait < minWait) minWait = wait
    }
  }
  if (Number.isFinite(minWait)) scheduleAvatarClock(minWait)
}

function onAvatarClockVisibility() {
  if (document.hidden) {
    stopAvatarClockLoop()
  } else if (hasVisibleAvatarSub()) {
    scheduleAvatarClock(0)
  }
}

function getAvatarObserver(): IntersectionObserver | undefined {
  if (avatarObserver || typeof IntersectionObserver === 'undefined') return avatarObserver
  avatarObserver = new IntersectionObserver(entries => {
    let becameVisible = false
    for (const entry of entries) {
      const subs = avatarTargetSubs.get(entry.target)
      if (!subs) continue
      for (const sub of subs) {
        if (sub.visible !== entry.isIntersecting) {
          sub.visible = entry.isIntersecting
          if (entry.isIntersecting) becameVisible = true
        }
      }
    }
    if (becameVisible) scheduleAvatarClock(0)
    else if (!hasVisibleAvatarSub()) stopAvatarClockLoop()
  })
  return avatarObserver
}

// Dialogue portraits and mounted avatars share one rAF-aligned clock. Stop
// repainting when replaced, scrolled offscreen, hidden, or reduced-motion.
export function animateAvatar(
  dynamic: boolean,
  paint: (seconds: number) => void,
  interval = 50,
  target?: Element | null
) {
  paint(0)
  if (!dynamic || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const now = performance.now()
  const sub: AvatarClockSubscription = {
    paint,
    interval: Math.max(16, interval),
    started: now,
    lastPaint: now,
    visible: true,
    target
  }
  avatarClockSubs.add(sub)
  if (target) {
    let bucket = avatarTargetSubs.get(target)
    if (!bucket) {
      bucket = new Set()
      avatarTargetSubs.set(target, bucket)
      getAvatarObserver()?.observe(target)
    }
    bucket.add(sub)
  }
  if (!avatarClockListening && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onAvatarClockVisibility)
    avatarClockListening = true
  }
  scheduleAvatarClock(sub.interval)
  return () => {
    avatarClockSubs.delete(sub)
    if (target) {
      const bucket = avatarTargetSubs.get(target)
      if (bucket) {
        bucket.delete(sub)
        if (!bucket.size) {
          avatarTargetSubs.delete(target)
          avatarObserver?.unobserve(target)
        }
      }
    }
    if (!avatarClockSubs.size) {
      stopAvatarClockLoop()
      if (avatarClockListening && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onAvatarClockVisibility)
        avatarClockListening = false
      }
    } else if (!hasVisibleAvatarSub()) {
      stopAvatarClockLoop()
    }
  }
}

// The artwork is drawn in world units on the campus. A small list avatar
// only needs enough backing pixels for its own visible size.
export function avatarThumbnail([w, h]: number[], size: number) {
  const scale = Math.min(1, Math.max(48, Math.min(512, size * 2)) / Math.max(w, h))
  return [Math.ceil(w * scale), Math.ceil(h * scale)]
}

export function PixelAvatar({
  avatar,
  size = 42,
  pixelOnly = false,
  full = false,
  isBoss = false,
  expression,
  activity,
  className,
  ariaLabel
}: {
  avatar?: AvatarSpec | null
  size?: number
  /** Campus sprites and the paper-doll editor must show the actual pixel body. */
  pixelOnly?: boolean
  full?: boolean
  isBoss?: boolean
  expression?: PersonEyes
  activity?: PersonActivity
  className?: string
  ariaLabel?: string
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const spec = normalizeAvatar(avatar, isBoss)
  const portrait = pixelOnly ? undefined : portraitArt(spec)
  const key = `${spec.form}|${spec.skin}|${spec.hair.style}|${spec.hair.color}|${spec.outfit.style}|${spec.outfit.color}|${spec.accessory}|${spec.hat}|${full ? 1 : 0}|${isBoss}`

  const body = bodyArt(spec)
  useEffect(() => animateAvatar(animatedDrawing(portrait ?? body) || (!portrait && !!activity), t => {
    if (!ref.current) return
    if (portrait) {
      const thinking = activity === 'thinking'
      drawCustomPortrait(ref.current, portrait, thinking ? 'think' : 'listen', expression ?? (thinking ? 'focus' : ''), t)
    } else {
      drawAvatarSprite(ref.current, spec, full, isBoss, expression, activity, t)
    }
  }, body || portrait ? 50 : 125, ref.current), [key, body, portrait, expression, activity, size])

  const [w, h] = portrait ? avatarThumbnail(portraitCanvas(portrait), size)
    : body && sceneBody(body) ? avatarThumbnail(bodyExtent(body), size) : full ? [40, 44] : [32, 32]
  const cssW = size
  const cssH = full ? Math.round(size * (portrait ? 136 / 116 : 44 / 40)) : size

  return createElement('canvas', {
    ref,
    width: w,
    height: h,
    className: className ? `avatar ${className}` : 'avatar',
    style: { width: `${cssW}px`, height: `${cssH}px`, objectFit: portrait || body ? 'contain' : undefined },
    'data-custom-portrait': portrait ? 'true' : undefined,
    role: ariaLabel ? 'img' : undefined,
    'aria-label': ariaLabel
  })
}

// Alternate artwork can leave transparent rows below the figure, even after fitting the canvas.
// Measure the bottom gap once on frame 0 via a transient offscreen probe and cache per art+layout
// so animated portraits never call getImageData/putImageData on the display canvas at 20fps.
const portraitBottomGapCache = new WeakMap<object, Map<string, number>>()

function measurePortraitBottomGap(
  art: object,
  cacheKey: string,
  width: number,
  height: number,
  spec: AvatarSpec,
  mood: LinxiMood
): number {
  let bucket = portraitBottomGapCache.get(art)
  const cached = bucket?.get(cacheKey)
  if (cached !== undefined) return cached
  const probe = document.createElement('canvas')
  probe.width = width
  probe.height = height
  let gap = 0
  try {
    const ctx = probe.getContext('2d', { willReadFrequently: true })
    if (ctx) {
      drawLinxiPortrait(probe, spec, mood, 0)
      const frame = ctx.getImageData(0, 0, width, height)
      let alpha = frame.data.length - 1
      while (alpha >= 0 && !frame.data[alpha]) alpha -= 4
      if (alpha >= 0) {
        gap = height - 1 - Math.floor(alpha / (width * 4))
      }
    }
  } finally {
    releaseCanvas(probe)
  }
  if (!bucket) portraitBottomGapCache.set(art, bucket = new Map())
  bucket.set(cacheKey, gap)
  return gap
}

export function LinxiPortrait({
  avatar,
  mood = 'listen',
  className,
  id = 'portrait',
  ariaLabel
}: {
  avatar?: AvatarSpec | null
  mood?: LinxiMood
  className?: string
  id?: string
  ariaLabel?: string
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useLanguage()
  const spec = avatar ?? DEFAULT_SECRETARY_AVATAR
  const key = `${spec.skin}|${spec.hair.style}|${spec.hair.color}|${spec.outfit.style}|${spec.outfit.color}|${spec.accessory}|${mood}`

  const portrait = portraitArt(spec)
  const body = bodyArt(spec)
  const [w, h] = portraitCanvas(portrait)
  const resolution = Math.max(1, w / 116, h / 136)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const art = portrait ?? body
    const gap = id === 'portrait' && art
      ? measurePortraitBottomGap(art, `${key}|${canvas.width}x${canvas.height}`, canvas.width, canvas.height, spec, mood)
      : 0
    return animateAvatar(animatedDrawing(art), t => {
      if (gap) {
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.save()
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.translate(0, gap)
          drawLinxiPortrait(canvas, spec, mood, t)
          ctx.restore()
          return
        }
      }
      drawLinxiPortrait(canvas, spec, mood, t)
    }, 50, canvas)
  }, [key, body, portrait, id])

  return createElement('canvas', {
    ref,
    id,
    width: Math.ceil(116 * resolution),
    height: Math.ceil(136 * resolution),
    className: className ? `linxi-portrait ${className}` : 'linxi-portrait',
    role: 'img',
    'data-mood': mood,
    'data-custom-portrait': portrait || body ? 'true' : undefined,
    'aria-label': ariaLabel ?? tr('campus.portrait')
  })
}
