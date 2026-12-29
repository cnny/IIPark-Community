import type { CampusLight as Conditions } from './environment.js'

interface SurfaceInk {
  surface?: string
  reflection?: string
  splash?: string
  coverage?: number
}

// Keep the sensor readings numeric. Only the scene painters receive these
// optional brushes, and each one replaces just the corresponding native pass.
type WeatherLayer = (ctx: CanvasRenderingContext2D, cam: Camera, light: Conditions, t: number) => void
export interface PaintedLight extends Conditions {
  paint?: {
    rain?: SurfaceInk
    snow?: SurfaceInk
    sun?: { color?: string; opacity?: number; shadow?: string; beam?: string }
    sky?: Partial<Record<'day' | 'twilight' | 'night', [string, string, string]>>
    cloud?: object
    fog?: object
    outdoor: WeatherLayer
    ground: WeatherLayer
  }
}
type CampusLight = PaintedLight

const radians = Math.PI / 180
// Keep each particle in the same column across frames, even as the camera pans.
const drops = Array.from({ length: 640 }, () => ({
  x: Math.random(), y: Math.random(), depth: 0.6 + Math.random() * 0.62
}))

function diamond(ctx: CanvasRenderingContext2D, radius: number) {
  ctx.beginPath()
  ctx.moveTo(0, -radius / 2)
  ctx.lineTo(radius, 0)
  ctx.lineTo(0, radius / 2)
  ctx.lineTo(-radius, 0)
  ctx.closePath()
}

const GROUND_GLOW_SIZE = 96
const MAX_GROUND_GLOW_SPRITES = 32
const groundGlowCache = new Map<string, HTMLCanvasElement>()

function getGroundGlowSprite(color: string, innerRatio: number): HTMLCanvasElement {
  const q = Math.round(Math.max(0, Math.min(0.9, innerRatio)) * 20) / 20
  const key = `${color}|${q}`
  let sprite = groundGlowCache.get(key)
  if (sprite) return sprite
  if (groundGlowCache.size >= MAX_GROUND_GLOW_SPRITES) {
    const oldest = groundGlowCache.entries().next().value
    if (oldest) {
      oldest[1].width = 0
      oldest[1].height = 0
      groundGlowCache.delete(oldest[0])
    }
  }
  sprite = document.createElement('canvas')
  sprite.width = GROUND_GLOW_SIZE
  sprite.height = GROUND_GLOW_SIZE
  const ink = sprite.getContext('2d')
  if (ink) {
    const half = GROUND_GLOW_SIZE / 2
    const grad = ink.createRadialGradient(half, half, half * q, half, half, half)
    grad.addColorStop(0, color)
    grad.addColorStop(1, 'transparent')
    ink.fillStyle = grad
    ink.fillRect(0, 0, GROUND_GLOW_SIZE, GROUND_GLOW_SIZE)
  }
  groundGlowCache.set(key, sprite)
  return sprite
}

// Paving sits flush with each foundation. Reflections begin at the front walls.
export function drawGround(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number,
  base: number, light: CampusLight, t: number) {
  const rain = light.paint?.rain
  const wet = light.rain * (rain?.coverage ?? 1)
  ctx.save()
  ctx.translate(x, y + base)
  // Light reflected off wet paving is strongest near lit windows.
  if (wet || light.daylight < 0.6) {
    const color = wet && rain?.reflection ? rain.reflection : base === 28 ? '#ffba79' : '#76e5ed'
    const outer = radius + 48
    const sprite = getGroundGlowSprite(color, (radius * 0.45) / outer)
    ctx.save()
    ctx.scale(1, 0.53)
    ctx.globalAlpha = 0.22 * (1 - light.daylight) + 0.18 * wet
    const prevSmooth = ctx.imageSmoothingEnabled
    if (!prevSmooth) ctx.imageSmoothingEnabled = true
    ctx.drawImage(sprite, -outer, -outer, outer * 2, outer * 2)
    if (!prevSmooth) ctx.imageSmoothingEnabled = false
    ctx.restore()
  }
  diamond(ctx, radius + 10)
  ctx.globalAlpha = 0.23
  ctx.fillStyle = '#07172e'
  ctx.fill()
  diamond(ctx, radius + 4)
  ctx.globalAlpha = 0.6
  ctx.fill()
  if (wet) {
    const seed = Math.abs(x + y) % 100
    for (let i = 0; i < 60; i++) {
      const { x: u, y: v } = drops[seed + i]
      const dx = Math.round((2 * u - 1) * radius)
      const dy = Math.round((radius - Math.abs(dx)) / 2 + v * 30)
      ctx.fillStyle = rain?.reflection ?? (base === 28 ? '#ffcd8e' : '#94f4ff')
      ctx.globalAlpha = (1 - v) * (0.2 + light.rain * 0.55) * (rain?.coverage ?? 1)
      ctx.fillRect(dx, dy, Math.round(2 + 7 * u), 1)
      if (i % 4) continue
      const age = wrap(t * 1.8 + v, 1)
      const w = 1 + Math.round(age * 6)
      ctx.globalAlpha = (1 - age) * (0.38 + 0.55 * light.rain) * (rain?.coverage ?? 1)
      ctx.fillStyle = rain?.splash ?? '#d0f2ff'
      ctx.fillRect(dx - w, dy + 2, w * 2, 1)
      ctx.fillRect(dx - w + 1, dy - 1, w * 2 - 2, 1)
    }
  }
  ctx.restore()
}

// The top of the map is north. Project the north/south component at half scale.
export function drawSunShadow(ctx: CanvasRenderingContext2D, x: number, y: number, light: CampusLight, radius: number) {
  if (light.sunlight <= 0 || light.altitude <= 0) return
  const bearing = light.azimuth * radians
  const length = Math.min(82, 32 / Math.tan(light.altitude * radians))
  const dx = Math.round(-Math.sin(bearing) * length)
  const dy = Math.round(Math.cos(bearing) * length / 2)
  ctx.save()
  ctx.translate(x + dx, y + dy)
  ctx.fillStyle = light.paint?.sun?.shadow ?? '#061731'
  ctx.globalAlpha = 0.35 * light.sunlight * (light.paint?.sun?.opacity ?? 1)
  diamond(ctx, radius)
  ctx.fill()
  ctx.restore()
}

export function skyColor(light: CampusLight, night: number, day: number, dusk: number, stop?: 0 | 1 | 2) {
  const sky = light.paint?.sky
  if (sky && stop !== undefined) {
    if (sky.night) night = parseInt(sky.night[stop].slice(1), 16)
    if (sky.day) day = parseInt(sky.day[stop].slice(1), 16)
    if (sky.twilight) dusk = parseInt(sky.twilight[stop].slice(1), 16)
  }
  const warmth = light.twilight * (1 - light.cloud * 0.75)
  const haze = light.cloud * 0.55 + light.fog * 0.45
  const channel = (shift: number) => {
    const a = (night >> shift) & 255
    const b = (day >> shift) & 255
    const c = (dusk >> shift) & 255
    const clear = (a + (b - a) * light.daylight) * (1 - warmth) + c * warmth
    return Math.round(clear * (1 - haze) + (39 + 86 * light.daylight + 25 * light.fog) * haze)
  }
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`
}

interface Camera { cx: number; cy: number; w: number; h: number; scale: number }

const BASE_PLAZA_TILE = 36
const MIN_PLAZA_TILE_PX = 8
const MIN_PLAZA_RIPPLE_SCALE = 0.25
const PLAZA_PATTERN_COLS = 6
const PLAZA_PATTERN_ROWS = 12 // Must remain even so staggered odd/even rows tile seamlessly.
const PLAZA_PATTERN_W = PLAZA_PATTERN_COLS * 2 * BASE_PLAZA_TILE
const PLAZA_PATTERN_H = (PLAZA_PATTERN_ROWS * BASE_PLAZA_TILE) / 2

let plazaTile: CanvasRenderingContext2D | undefined
let plazaPattern: CanvasPattern | null = null
let plazaPatternOwner: CanvasRenderingContext2D | undefined
let plazaKey = ''

let plazaRippleTile: CanvasRenderingContext2D | undefined
let plazaRipplePattern: CanvasPattern | null = null
let plazaRippleOwner: CanvasRenderingContext2D | undefined
let plazaRippleKey = ''

function wrapIndex(i: number, period: number) {
  return ((i % period) + period) % period
}

function plazaTileMultiplier(scale: number) {
  let mult = 1
  while (BASE_PLAZA_TILE * mult * scale < MIN_PLAZA_TILE_PX) mult *= 2
  return mult
}

/** Layer animated plaza rain ripples in world space using a small repeatable pattern tile. */
export function drawPlazaRipples(ctx: CanvasRenderingContext2D, cam: Camera, light: CampusLight, t: number) {
  if (light.rain <= 0 || light.paint?.rain || cam.scale < MIN_PLAZA_RIPPLE_SCALE) return
  const tileMult = plazaTileMultiplier(cam.scale)
  const key = `${light.rain.toFixed(3)}|${t}`
  if (key !== plazaRippleKey || !plazaRipplePattern) {
    if (!plazaRippleTile) {
      const canvas = document.createElement('canvas')
      canvas.width = PLAZA_PATTERN_W
      canvas.height = PLAZA_PATTERN_H
      plazaRippleTile = canvas.getContext('2d')!
      plazaRippleTile.imageSmoothingEnabled = false
    }
    plazaRippleTile.clearRect(0, 0, PLAZA_PATTERN_W, PLAZA_PATTERN_H)
    plazaRippleTile.fillStyle = '#c8f2ff'
    for (let row = 0; row < PLAZA_PATTERN_ROWS; row++) {
      const dy = (row * BASE_PLAZA_TILE) / 2
      for (let col = 0; col < PLAZA_PATTERN_COLS; col++) {
        const sample = drops[Math.abs(row * 73 + col * 229) % drops.length]
        if (sample.y >= 0.3) continue
        const dx = (2 * col + (row & 1)) * BASE_PLAZA_TILE
        const age = wrap(t * 1.5 + sample.x, 1)
        const size = Math.round(age * 6)
        const rx = dx + Math.round((sample.x - 0.5) * BASE_PLAZA_TILE)
        plazaRippleTile.globalAlpha = (1 - age) * light.rain * 0.7
        for (const ox of [0, -PLAZA_PATTERN_W, PLAZA_PATTERN_W]) {
          const x0 = rx + ox - size
          if (x0 + size * 2 <= 0 || x0 >= PLAZA_PATTERN_W) continue
          for (const oy of [0, -PLAZA_PATTERN_H, PLAZA_PATTERN_H]) {
            const y0 = dy + oy
            if (y0 + 1 <= 0 || y0 - 2 >= PLAZA_PATTERN_H) continue
            plazaRippleTile.fillRect(x0, y0, size * 2, 1)
            plazaRippleTile.fillRect(x0 + 1, y0 - 2, size * 2 - 2, 1)
          }
        }
      }
    }
    plazaRippleTile.globalAlpha = 1
    plazaRipplePattern = ctx.createPattern(plazaRippleTile.canvas, 'repeat')
    plazaRippleOwner = ctx
    plazaRippleKey = key
  } else if (plazaRippleOwner !== ctx && plazaRippleTile) {
    plazaRipplePattern = ctx.createPattern(plazaRippleTile.canvas, 'repeat')
    plazaRippleOwner = ctx
  }
  if (!plazaRipplePattern) return
  const viewW = cam.w / cam.scale + 4
  const viewH = cam.h / cam.scale + 4
  ctx.save()
  if (tileMult !== 1) ctx.scale(tileMult, tileMult)
  ctx.fillStyle = plazaRipplePattern
  ctx.fillRect((cam.cx - viewW / 2) / tileMult, (cam.cy - viewH / 2) / tileMult, viewW / tileMult, viewH / tileMult)
  ctx.restore()
}

// Only the windows see sky. The overview looks down on one continuous tiled plaza.
export function drawPlaza(ctx: CanvasRenderingContext2D, cam: Camera, light: CampusLight, t: number, includeRipples = true) {
  const { w, h, scale, cx, cy } = cam
  const bearing = light.azimuth * radians
  ctx.save()
  ctx.scale(w, h)
  const x = 0.49 + 0.33 * Math.sin(bearing) * light.sunlight
  const y = 0.46 - 0.27 * Math.cos(bearing) * light.sunlight
  const paving = light.paint?.sky ? ctx.createLinearGradient(0, 0, 0, 1) : ctx.createRadialGradient(x, y, 0, x, y, 0.83)
  paving.addColorStop(0, skyColor(light, 0x213e5d, 0x81b2c5, 0xffbb81, 0))
  paving.addColorStop(0.57, skyColor(light, 0x142741, 0x476d92, 0x8c6786, 1))
  paving.addColorStop(1, skyColor(light, 0x0b162a, 0x203b5b, 0x2c385d, 2))
  ctx.fillStyle = paving
  ctx.fillRect(0, 0, 1, 1)
  if (light.snow && !light.paint?.snow) {
    ctx.fillStyle = '#e9faff'
    ctx.globalAlpha = 0.28 + 0.4 * light.snow
    ctx.fillRect(0, 0, 1, 1)
  }
  ctx.restore()

  // Follow the same 2:1 projection as the room floors, baked into a small repeatable
  // tile pattern so panning, zooming and rain remain O(1) instead of issuing tens of
  // thousands of diamond path draws per frame.
  const tileMult = plazaTileMultiplier(scale)
  const patternScale = scale * tileMult
  const strokeW = Math.round(Math.max(0.5, Math.min(2.5, 1 / Math.max(0.05, patternScale))) * 2) / 2
  const strokeAlpha = Math.round((0.05 + light.rain * 0.05) * 100) / 100
  const key = `${strokeAlpha}|${strokeW}`
  if (key !== plazaKey || !plazaPattern) {
    if (!plazaTile) {
      const canvas = document.createElement('canvas')
      canvas.width = PLAZA_PATTERN_W
      canvas.height = PLAZA_PATTERN_H
      plazaTile = canvas.getContext('2d')!
    }
    plazaTile.clearRect(0, 0, PLAZA_PATTERN_W, PLAZA_PATTERN_H)
    plazaTile.lineWidth = strokeW
    plazaTile.strokeStyle = '#081b36'
    for (let row = -1; row <= PLAZA_PATTERN_ROWS + 1; row++) {
      const wrappedRow = wrapIndex(row, PLAZA_PATTERN_ROWS)
      const dy = (row * BASE_PLAZA_TILE) / 2
      for (let col = -1; col <= PLAZA_PATTERN_COLS + 1; col++) {
        const wrappedCol = wrapIndex(col, PLAZA_PATTERN_COLS)
        const dx = (2 * col + (row & 1)) * BASE_PLAZA_TILE
        const sample = drops[Math.abs(wrappedRow * 73 + wrappedCol * 229) % drops.length]
        plazaTile.save()
        plazaTile.translate(dx, dy)
        diamond(plazaTile, BASE_PLAZA_TILE)
        plazaTile.globalAlpha = strokeAlpha
        plazaTile.stroke()
        plazaTile.globalAlpha = sample.x * 0.065
        plazaTile.fillStyle = sample.y < 0.5 ? '#a1e4ff' : '#01142d'
        plazaTile.fill()
        plazaTile.restore()
      }
    }
    plazaTile.globalAlpha = 1
    plazaPattern = ctx.createPattern(plazaTile.canvas, 'repeat')
    plazaPatternOwner = ctx
    plazaKey = key
  } else if (plazaPatternOwner !== ctx && plazaTile) {
    plazaPattern = ctx.createPattern(plazaTile.canvas, 'repeat')
    plazaPatternOwner = ctx
  }

  const ox = Math.round(w / 2 - cx * scale)
  const oy = Math.round(h / 2 - cy * scale)
  if (plazaPattern) {
    ctx.save()
    ctx.translate(ox, oy)
    ctx.scale(patternScale, patternScale)
    ctx.fillStyle = plazaPattern
    ctx.fillRect(-ox / patternScale - 2, -oy / patternScale - 2, w / patternScale + 4, h / patternScale + 4)
    ctx.restore()
  }
  if (includeRipples && light.rain > 0 && !light.paint?.rain && scale >= MIN_PLAZA_RIPPLE_SCALE) {
    ctx.save()
    ctx.translate(ox, oy)
    ctx.scale(scale, scale)
    drawPlazaRipples(ctx, cam, light, t)
    ctx.restore()
  }
}

function wrap(x: number, width: number) {
  return x - Math.floor(x / width) * width
}

export function drawClouds(ctx: CanvasRenderingContext2D, w: number, h: number, light: CampusLight, t: number, scale: number) {
  const cloud = light.paint?.cloud ? 0 : light.cloud
  const fog = light.paint?.fog ? 0 : light.fog
  if (!cloud && !fog) return
  const drift = -Math.sin(light.windDirection * radians) * Math.min(light.windSpeed, 60) * t
  ctx.save()
  ctx.fillStyle = '#dfedf6'
  for (let i = 0; i < 22; i++) {
    const size = scale * (1 + i % 3)
    const x = Math.round(wrap(i * 383 + drift * size * 0.04, w + 54 * size) - 54 * size)
    const y = Math.round(wrap(i * 151, h))
    ctx.globalAlpha = (0.06 * cloud + 0.09 * fog) * (0.6 + light.daylight)
    ctx.fillRect(x, y, 54 * size, size)
    ctx.fillRect(x + 7 * size, y - 2 * size, 33 * size, 2 * size)
    ctx.fillRect(x + 14 * size, y - 4 * size, 14 * size, 2 * size)
  }
  ctx.restore()
}

const OUTDOOR_TILE_W = 576
const OUTDOOR_TILE_H = 384
let outdoorTile: CanvasRenderingContext2D | undefined
let outdoorPattern: CanvasPattern | null = null
let outdoorKey = ''

export function clearWeatherArtCache() {
  if (outdoorTile) {
    outdoorTile.canvas.width = 0
    outdoorTile.canvas.height = 0
    outdoorTile = undefined
  }
  outdoorPattern = null
  outdoorKey = ''
  if (plazaTile) {
    plazaTile.canvas.width = 0
    plazaTile.canvas.height = 0
    plazaTile = undefined
  }
  plazaPattern = null
  plazaPatternOwner = undefined
  plazaKey = ''
  if (plazaRippleTile) {
    plazaRippleTile.canvas.width = 0
    plazaRippleTile.canvas.height = 0
    plazaRippleTile = undefined
  }
  plazaRipplePattern = null
  plazaRippleOwner = undefined
  plazaRippleKey = ''
  for (const sprite of groundGlowCache.values()) {
    sprite.width = 0
    sprite.height = 0
  }
  groundGlowCache.clear()
}

// Use fixed world-space periods rendered into one repeating tile so zooming
// out across large campuses remains O(1) instead of tiling millions of drops.
export function drawOutdoorWeather(ctx: CanvasRenderingContext2D, cam: Camera, light: CampusLight, t: number) {
  light.paint?.outdoor(ctx, cam, light, t)
  const rainfall = light.paint?.rain ? 0 : light.rain
  const snowfall = light.paint?.snow ? 0 : light.snow
  if (!rainfall && !snowfall) return
  const wind = -Math.sin(light.windDirection * radians) * Math.min(light.windSpeed, 60)
  const key = `${rainfall.toFixed(3)},${snowfall.toFixed(3)},${wind.toFixed(2)},${t}`
  if (key !== outdoorKey || !outdoorPattern) {
    if (!outdoorTile) {
      const canvas = document.createElement('canvas')
      canvas.width = OUTDOOR_TILE_W
      canvas.height = OUTDOOR_TILE_H
      outdoorTile = canvas.getContext('2d')!
      outdoorTile.imageSmoothingEnabled = false
    }
    outdoorTile.clearRect(0, 0, OUTDOOR_TILE_W, OUTDOOR_TILE_H)
    for (const snow of [false, true]) {
      const amount = snow ? snowfall : rainfall
      if (!amount) continue
      const count = Math.ceil(380 * (0.15 + amount))
      outdoorTile.fillStyle = snow ? '#fffdf1' : '#c6ebff'
      for (let i = 0; i < count; i++) {
        const { x: u, y: v, depth } = drops[i]
        const fall = t * depth * (snow ? 17 : 142)
        const drift = (wind / (snow ? 40 : 79)) * wrap(fall, OUTDOOR_TILE_H)
        const x0 = Math.floor(wrap(u * OUTDOOR_TILE_W + drift + (snow ? 5 * Math.sin(i + t) : 0), OUTDOOR_TILE_W))
        const y0 = Math.floor(wrap(v * OUTDOOR_TILE_H + fall, OUTDOOR_TILE_H))
        outdoorTile.globalAlpha = depth * (snow ? 0.76 : 0.44) * Math.min(1, amount * 10)
        if (snow) {
          const side = depth > 1 ? 2 : 1
          outdoorTile.fillRect(x0, y0, side, side)
        } else {
          for (let j = 0; j < 4 * depth; j++) {
            const px = wrap(x0 + Math.round(wind * j / 79), OUTDOOR_TILE_W)
            const py = wrap(y0 + j, OUTDOOR_TILE_H)
            outdoorTile.fillRect(px, py, 1, 1)
          }
        }
      }
    }
    outdoorTile.globalAlpha = 1
    outdoorPattern = ctx.createPattern(outdoorTile.canvas, 'repeat')
    outdoorKey = key
  }
  if (!outdoorPattern) return
  const w = cam.w / cam.scale + 2
  const h = cam.h / cam.scale + 2
  ctx.save()
  ctx.fillStyle = outdoorPattern
  ctx.fillRect(cam.cx - w / 2, cam.cy - h / 2, w, h)
  ctx.restore()
}
