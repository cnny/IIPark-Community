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

// Paving sits flush with each foundation. Reflections begin at the front walls.
export function drawGround(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number,
  base: number, light: CampusLight, t: number) {
  const rain = light.paint?.rain
  const wet = light.rain * (rain?.coverage ?? 1)
  ctx.save()
  ctx.translate(x, y + base)
  // Light reflected off wet paving is strongest near lit windows.
  if (wet || light.daylight < 0.6) {
    const glow = ctx.createRadialGradient(0, 0, radius * 0.45, 0, 0, radius + 48)
    glow.addColorStop(0, wet && rain?.reflection ? rain.reflection : base === 28 ? '#ffba79' : '#76e5ed')
    glow.addColorStop(1, 'transparent')
    ctx.save()
    ctx.scale(1, 0.53)
    ctx.globalAlpha = 0.22 * (1 - light.daylight) + 0.18 * wet
    ctx.fillStyle = glow
    ctx.fillRect(-radius - 48, -radius - 48, 2 * radius + 96, 2 * radius + 96)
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

// Only the windows see sky. The overview looks down on one continuous tiled plaza.
export function drawPlaza(ctx: CanvasRenderingContext2D, cam: Camera, light: CampusLight, t: number) {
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

  // Follow the same 2:1 projection as the room floors, including when panning.
  ctx.save()
  const ox = Math.round(w / 2 - cx * scale)
  const oy = Math.round(h / 2 - cy * scale)
  const tile = 36
  ctx.translate(ox, oy)
  ctx.scale(scale, scale)
  ctx.lineWidth = 1 / scale
  ctx.strokeStyle = '#081b36'
  const firstCol = Math.floor(-ox / (2 * tile * scale)) - 1
  const lastCol = (w - ox) / (2 * tile * scale) + 1
  const firstRow = Math.floor(-oy * 2 / (tile * scale)) - 1
  const lastRow = (h - oy) * 2 / (tile * scale) + 1
  for (let row = firstRow; row < lastRow; row++) {
    for (let col = firstCol; col < lastCol; col++) {
      const dx = (2 * col + (row & 1)) * tile
      const dy = row * tile / 2
      const sample = drops[Math.abs(row * 73 + col * 229) % drops.length]
      ctx.translate(dx, dy)
      diamond(ctx, tile)
      ctx.globalAlpha = 0.05 + light.rain * 0.05
      ctx.stroke()
      ctx.globalAlpha = sample.x * 0.065
      ctx.fillStyle = sample.y < 0.5 ? '#a1e4ff' : '#01142d'
      ctx.fill()
      if (light.rain && !light.paint?.rain && sample.y < 0.3) {
        const age = wrap(t * 1.5 + sample.x, 1)
        const size = Math.round(age * 6)
        const rx = Math.round((sample.x - 0.5) * tile)
        ctx.fillStyle = '#c8f2ff'
        ctx.globalAlpha = (1 - age) * light.rain * 0.7
        ctx.fillRect(rx - size, 0, size * 2, 1)
        ctx.fillRect(rx - size + 1, -2, size * 2 - 2, 1)
      }
      ctx.translate(-dx, -dy)
    }
  }
  ctx.restore()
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

// Use fixed world-space periods. Changing the zoom or opening a sidebar must
// not change the period of the animation and reshuffle every falling drop.
export function drawOutdoorWeather(ctx: CanvasRenderingContext2D, cam: Camera, light: CampusLight, t: number) {
  light.paint?.outdoor(ctx, cam, light, t)
  const rainfall = light.paint?.rain ? 0 : light.rain
  const snowfall = light.paint?.snow ? 0 : light.snow
  if (!rainfall && !snowfall) return
  const w = cam.w / cam.scale
  const h = cam.h / cam.scale
  const left = cam.cx - w / 2 - 12
  const top = cam.cy - h / 2 - 12
  const wind = -Math.sin(light.windDirection * radians) * Math.min(light.windSpeed, 60)
  const spanX = 576
  const spanY = 384
  ctx.save()
  for (const snow of [false, true]) {
    const amount = snow ? snowfall : rainfall
    if (!amount) continue
    const count = Math.ceil(380 * (0.15 + amount))
    ctx.fillStyle = snow ? '#fffdf1' : '#c6ebff'
    for (let i = 0; i < count; i++) {
      const { x: u, y: v, depth } = drops[i]
      const fall = t * depth * (snow ? 17 : 142)
      const drift = (wind / (snow ? 40 : 79)) * wrap(fall, spanY)
      const x0 = left + wrap(u * spanX + drift + (snow ? 5 * Math.sin(i + t) : 0) - left, spanX)
      const y0 = top + wrap(v * spanY + fall - top, spanY)
      ctx.globalAlpha = depth * (snow ? 0.76 : 0.44) * Math.min(1, amount * 10)
      for (let y = Math.floor(y0); y < top + h + 24; y += spanY) {
        for (let x = Math.floor(x0); x < left + w + 24; x += spanX) {
          if (snow) {
            const side = depth > 1 ? 2 : 1
            ctx.fillRect(x, y, side, side)
          } else {
            for (let j = 0; j < 4 * depth; j++) ctx.fillRect(x + Math.round(wind * j / 79), y + j, 1, 1)
          }
        }
      }
    }
  }
  ctx.restore()
}
