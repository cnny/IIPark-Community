#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

const desktop = path.resolve(import.meta.dirname, '..')
const build = path.join(desktop, 'build')

const logo = path.join(desktop, 'assets/iipark-logo.png')

async function buildIcon({ tileSize, inset, cornerRadius, includeDropShadow }) {
  const canvas = 1024
  const scale = tileSize / canvas
  const emblem = await sharp(logo).trim({ threshold: 24 }).resize(Math.round(tileSize * 0.86)).png().toBuffer()
  const background = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#132645" />
      <stop offset="48%" stop-color="#0b1526" />
      <stop offset="100%" stop-color="#060c18" />
    </linearGradient>
    <linearGradient id="rimGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#84f2d1" stop-opacity="0.52" />
      <stop offset="45%" stop-color="#385b8e" stop-opacity="0.28" />
      <stop offset="100%" stop-color="#ffd18a" stop-opacity="0.46" />
    </linearGradient>
    <radialGradient id="cyanAura" cx="38%" cy="46%" r="44%">
      <stop offset="0%" stop-color="#84f2d1" stop-opacity="0.28" />
      <stop offset="55%" stop-color="#48c9b0" stop-opacity="0.09" />
      <stop offset="100%" stop-color="#0b1526" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="goldAura" cx="68%" cy="54%" r="36%">
      <stop offset="0%" stop-color="#ffd18a" stop-opacity="0.24" />
      <stop offset="60%" stop-color="#f5b041" stop-opacity="0.07" />
      <stop offset="100%" stop-color="#0b1526" stop-opacity="0" />
    </radialGradient>
    ${
      includeDropShadow
        ? `<filter id="tileShadow" x="-15%" y="-15%" width="130%" height="135%">
      <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#02060f" flood-opacity="0.52" />
    </filter>`
        : ''
    }
    <clipPath id="tileClip">
      <rect x="0" y="0" width="1024" height="1024" rx="${cornerRadius}" ry="${cornerRadius}" />
    </clipPath>
  </defs>

  <g transform="translate(${inset}, ${inset}) scale(${scale})" ${includeDropShadow ? 'filter="url(#tileShadow)"' : ''}>
    <g clip-path="url(#tileClip)">
      <!-- Deep-space base -->
      <rect x="0" y="0" width="1024" height="1024" fill="url(#bgGrad)" />

      <!-- Ambient iipark glows -->
      <rect x="0" y="0" width="1024" height="1024" fill="url(#cyanAura)" />
      <rect x="0" y="0" width="1024" height="1024" fill="url(#goldAura)" />

      <!-- IIPark inner glass border -->
      <rect
        x="10"
        y="10"
        width="1004"
        height="1004"
        rx="${Math.max(0, cornerRadius - 10)}"
        ry="${Math.max(0, cornerRadius - 10)}"
        fill="none"
        stroke="url(#rimGrad)"
        stroke-width="14"
      />
    </g>
  </g>
</svg>`
  return sharp(Buffer.from(background)).composite([{ input: emblem, gravity: 'center' }]).png().toBuffer()
}

function encodeIco(pngEntries) {
  const count = pngEntries.length
  const header = Buffer.alloc(6 + count * 16)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // ICO
  header.writeUInt16LE(count, 4)

  let offset = header.length
  for (let i = 0; i < count; i++) {
    const { size, buffer } = pngEntries[i]
    const entryOffset = 6 + i * 16
    header[entryOffset] = size >= 256 ? 0 : size
    header[entryOffset + 1] = size >= 256 ? 0 : size
    header[entryOffset + 2] = 0
    header[entryOffset + 3] = 0
    header.writeUInt16LE(1, entryOffset + 4) // color planes
    header.writeUInt16LE(32, entryOffset + 6) // bpp
    header.writeUInt32LE(buffer.length, entryOffset + 8)
    header.writeUInt32LE(offset, entryOffset + 12)
    offset += buffer.length
  }

  return Buffer.concat([header, ...pngEntries.map((e) => e.buffer)])
}

mkdirSync(build, { recursive: true })

// 1. Full-bleed rounded 1024px PNG icon (favicon, window icon, readme/about)
const appIconPng = await buildIcon({ tileSize: 1024, inset: 0, cornerRadius: 224, includeDropShadow: false })
writeFileSync(path.join(build, 'icon.png'), appIconPng)

// 2. Multi-resolution Windows ICO
const icoEntries = await Promise.all(
  [16, 32, 48, 256].map(async (size) => ({
    size,
    buffer: await sharp(appIconPng).resize(size, size).png().toBuffer()
  }))
)
writeFileSync(path.join(build, 'icon.ico'), encodeIco(icoEntries))

// 3. macOS HIG 824px squircle tile centered on 1024px transparent canvas + .icns
if (process.platform === 'darwin') {
  const dock = path.join(build, 'dock-icon.png')
  writeFileSync(dock, await buildIcon({ tileSize: 824, inset: 100, cornerRadius: 228, includeDropShadow: true }))

  const temp = mkdtempSync(path.join(os.tmpdir(), 'iipark-icons-'))
  const iconset = path.join(temp, 'icon.iconset')
  try {
    mkdirSync(iconset)
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
        await sharp(dock).resize(size * scale, size * scale).png().toFile(path.join(iconset, name))
      }
    }
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', path.join(build, 'icon.icns')])
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
