import { paintBackdrop, paintTable, type TableSkin } from './edition-table.js'

// The painted walls and table change only with the windows. The live scene
// crossfades the layers and animates the participants separately.
type Paint = string | CanvasGradient

export function paintRoundTable(
  canvas: HTMLCanvasElement, day: boolean, closed: boolean, skin?: TableSkin, logo?: HTMLImageElement
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const g = ctx
  g.setTransform(canvas.width / 900, 0, 0, canvas.height / 510, 0, 0)
  const TAU = Math.PI * 2
  const rnd = (n: number) => {
    const seed = Math.sin(n * 345.18 + 22.32) * 653.66
    return seed - Math.floor(seed)
  }
  const alpha = (a: number, fn: () => void) => {
    g.save()
    g.globalAlpha *= a
    fn()
    g.restore()
  }
  function box(x: number, y: number, w: number, h: number, col: Paint) {
    g.fillStyle = col
    g.fillRect(x, y, w, h)
  }
  function oval(x: number, y: number, rx: number, ry: number, col: Paint, stroke = 0) {
    g.beginPath()
    g.ellipse(x, y, rx, ry, 0, 0, TAU)
    if (stroke) {
      g.strokeStyle = col
      g.lineWidth = stroke
      g.stroke()
    } else {
      g.fillStyle = col
      g.fill()
    }
  }
  function line(x: number, y: number, x1: number, y1: number, c: string, w = 2) {
    g.strokeStyle = c
    g.lineWidth = w
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x1, y1)
    g.stroke()
  }
  function poly(p: Array<[number, number]>, c: string) {
    g.fillStyle = c
    g.beginPath()
    p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
    g.closePath()
    g.fill()
  }
  function grad(y: number, h: number, a: string, b: string, c?: string) {
    const fill = g.createLinearGradient(0, y, 0, y + h)
    fill.addColorStop(0, a)
    fill.addColorStop(c?.length ? 0.62 : 1, b)
    if (c) fill.addColorStop(1, c)
    return fill
  }
  function glow(x: number, y: number, r: number, c: string) {
    const f = g.createRadialGradient(x, y, 0, x, y, r)
    f.addColorStop(0, c)
    f.addColorStop(1, c.slice(0, 7) + '00')
    box(x - r, y - r, r * 2, r * 2, f)
  }
  function shine(x: number, y: number, r: number, c: string) {
    poly(
      [
        [x, y - r],
        [x + r * 0.22, y - r * 0.2],
        [x + r * 0.77, y],
        [x + r * 0.22, y + r * 0.2],
        [x, y + r],
        [x - r * 0.22, y + r * 0.2],
        [x - r * 0.77, y],
        [x - r * 0.22, y - r * 0.2],
      ],
      c
    )
  }
  function scenery() {
    box(
      -8,
      -8,
      920,
      228,
      day ? grad(0, 194, '#619fcf', '#acddef', '#fff7cf') : grad(0, 192, '#111b46', '#3e579c', '#ef998f')
    )
    if (!day)
      for (let j = 3; j < 81; j++) {
        const x = 46 + rnd(j) * 802,
          y = 5 + rnd(j + 120) * 111
        alpha(0.64 + 0.35 * Math.sin(j), () => (j % 6 ? box(x, y, 2, 2, '#fff7d5') : shine(x, y, 5, '#fff8e2')))
      }
    const mx = day ? 303 : 567,
      my = day ? 67 : 58
    glow(mx, my, 104, day ? '#fff1a8c0' : '#b2eaff88')
    oval(mx, my, 30, 30, day ? '#fff8cb' : '#e2f6ff')
    if (!day) {
      oval(mx - 14, my + 6, 7, 6, '#bad8ec')
      oval(mx + 8, my - 10, 5, 4, '#bad8ec')
      oval(mx - 6, my + 14, 3, 3, '#bad8ec')
    }
    if (day)
      for (let i = 0; i < 9; i++) {
        const x = rnd(i) * 930 - 70,
          y = 18 + rnd(i + 51) * 95
        box(x, y, 114, 6, '#fffcea99')
        box(x + 21, y - 6, 62, 7, '#fffcea99')
        box(x + 37, y - 12, 32, 6, '#fffcea99')
      }
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i < 305; i++) {
        const y = 125 + 18 * k + 13 * Math.sin(i / 11 + k) + 9 * Math.sin(i / 18 - k) + 10 * rnd(i + 90)
        box(i * 3, Math.round(y / 3) * 3, 3, 95, (day ? ['#87bed0', '#6ba6bd'] : ['#43558c', '#273661'])[k])
      }
    }
    for (let i = 0; i <= 31; i++) {
      const h = 20 + Math.floor(rnd(i + 50) * 68),
        x = i * 30,
        top = 212 - h
      box(x, top, 28, h, day ? '#517b95' : '#19274a')
      box(x + 4, top - 6, 15, 6, day ? '#517b95' : '#19274a')
      for (let j = top + 6; j < 206; j += 9)
        for (let a = 3; a < 25; a += 8) if (rnd(j * a + i) > 0.54) box(x + a, j, 4, 4, day ? '#d8f2ec' : '#ffc884')
    }
  }
  function room() {
    scenery()
    if (closed) {
      box(0, 0, 900, 185, grad(0, 185, '#291e3b', '#553358', '#391f40'))
      for (let x = 0; x < 900; x += 28) {
        box(x, 0, 7, 185, '#180f2b50')
        box(x + 7, 0, 3, 185, '#9d597935')
        box(x + 10, 0, 9, 185, '#b36f8720')
      }
      box(0, 176, 900, 3, '#ca8f5a')
    }
    box(0, 210, 900, 302, grad(210, 300, '#825449', '#493344', '#271f33'))
    for (let y = 220; y < 530; y += 28) line(0, y, 900, y, '#382837', 3)
    for (let x = -420; x < 1500; x += 120) line(450 + (x - 450) * 0.48, 210, x, 510, '#342837', 3)
    if (!closed)
      for (let x of [17, 194, 345, 450, 555, 706, 883]) {
        if (x !== 450 && x !== 555) {
          box(x - 8, -8, 16, 206, '#18263f')
          box(x - 5, 0, 3, 198, '#597790')
          box(x + 5, 0, 2, 198, '#354869')
        }
      }
    if (!closed)
      for (let x of [66, 357, 594])
        poly(
          [
            [x, 0],
            [x + 32, 0],
            [x - 34, 183],
            [x - 65, 183],
          ],
          '#bbf3ff13'
        )
    box(0, 182, 900, 43, '#2d2131')
    box(0, 184, 900, 8, '#ac6b49')
    box(0, 184, 900, 2, '#ffd18d')
    box(0, 216, 900, 4, '#735245')
    for (let x = 0; x < 900; x += 20) box(x, 194, 3, 21, '#6c453c')
    for (let flip = 0; flip <= 1; flip++) {
      g.save()
      if (flip) {
        g.translate(900, 0)
        g.scale(-1, 1)
      }
      box(0, 0, 64, 220, '#231f36')
      box(64, 0, 6, 215, '#b36c4a')
      box(66, 0, 2, 214, '#ffcd75')
      poly(
        [
          [0, 0],
          [157, 0],
          [132, 38],
          [102, 80],
          [58, 129],
          [85, 222],
          [0, 248],
        ],
        '#53324a'
      )
      for (let j = 0; j < 4; j++)
        poly(
          [
            [11 + j * 32, 0],
            [32 + j * 32, 0],
            [33 + j * 7, 126],
            [26 + j * 17, 236],
            [j * 12, 238],
            [24 + j * 5, 126],
          ],
          j % 2 ? '#341e39' : '#804054'
        )
      box(11, 122, 50, 8, '#ffc674')
      box(11, 128, 50, 4, '#b0734a')
      line(54, 130, 67, 164, '#fabd70', 3)
      box(62, 158, 11, 19, '#d48757')
      line(143, 0, 143, 51, '#201e36', 3)
      box(130, 41, 26, 9, '#4f3040')
      box(119, 55, 48, 27, '#402637')
      poly(
        [
          [122, 50],
          [164, 50],
          [173, 64],
          [167, 84],
          [119, 84],
          [113, 63],
        ],
        '#b88c69'
      )
      box(120, 58, 46, 23, '#ffe1a2')
      box(124, 52, 38, 31, '#ffb055')
      box(131, 52, 24, 31, '#ffde81')
      box(115, 64, 56, 4, '#9e5b43')
      box(122, 82, 43, 5, '#592c34')
      box(140, 86, 6, 10, '#dc8863')
      glow(143, 66, 100, '#ffbd555e')
      g.restore()
    }
    oval(450, 354, 409, 151, '#201d32')
    oval(450, 351, 400, 145, '#4d4862')
    oval(450, 350, 389, 137, '#2b314d')
    oval(450, 350, 383, 132, '#81685e', 2)
    if (day && !closed)
      alpha(1, () => {
        poly(
          [
            [69, 24],
            [206, 24],
            [804, 445],
            [575, 459],
          ],
          '#fff9b31a'
        )
        glow(298, 72, 355, '#fff0c26a')
      })
  }
  function table() {
    oval(450, 333, 325, 124, '#112137c0')
    oval(450, 310, 323, 122, '#1e172d')
    oval(450, 302, 319, 123, grad(227, 209, '#462638', '#5f3442', '#352433'))
    oval(450, 293, 321, 122, '#d08851')
    oval(450, 289, 322, 122, '#432737')
    oval(450, 286, 321, 121, '#ffcc73')
    oval(450, 285, 318, 119, '#89523d')
    oval(450, 284, 303, 111, '#372537')
    oval(450, 283, 297, 108, '#cb8b4c')
    oval(450, 283, 294, 106, grad(184, 207, '#123838', '#286262', '#113c4b'))
    oval(450, 283, 282, 98, '#7aa59a99', 1.5)
    oval(450, 283, 214, 81, '#68aca859', 1.4)
    for (let j = 0; j < 60; j++) {
      const a = (j * TAU) / 60,
        x = Math.cos(a),
        y = Math.sin(a)
      if (j % 5 === 0) shine(450 + x * 310, 284 + y * 115, 6, '#ffd685')
      else oval(450 + x * 310, 284 + y * 115, 2, 1, '#c1824b')
    }
    for (let i = 0; i < 20; i++) {
      const a = (i * TAU) / 20,
        b = ((i + 0.5) * TAU) / 20
      poly(
        [
          [450 + Math.cos(a) * 71, 284 + Math.sin(a) * 45],
          [450 + Math.cos(b) * (i % 5 ? 90 : 127), 284 + Math.sin(b) * (i % 5 ? 53 : 66)],
          [450 + Math.cos(a + 0.32) * 71, 284 + Math.sin(a + 0.32) * 45],
        ],
        '#e4c67e73'
      )
    }
    oval(450, 283, 79, 49, '#ca9855')
    oval(450, 283, 76, 47, '#142f3d')
    oval(450, 283, 69, 42, '#a78053', 1.5)
  }
  function plants() {
    for (let flip = 0; flip < 2; flip++) {
      g.save()
      if (flip) {
        g.translate(900, 0)
        g.scale(-1, 1)
      }
      for (let j = 0; j < 16; j++) {
        const x = 6 + rnd(j + 54) * 126,
          y = 375 + rnd(j) * 122
        poly(
          [
            [0, 516],
            [x * 0.45, y + 10],
            [x, y],
            [x * 0.75, y + 52],
            [20, 510],
          ],
          ['#152738', '#254449', '#32514e'][j % 3]
        )
        line(0, 509, x, y, '#59806b', 1.6)
      }
      box(112, 461, 47, 44, '#472937')
      box(117, 467, 37, 32, '#f1a458')
      box(123, 470, 24, 27, '#ffe78a')
      poly(
        [
          [104, 463],
          [166, 463],
          [138, 442],
        ],
        '#292338'
      )
      box(132, 439, 7, 8, '#df9966')
      box(107, 502, 56, 6, '#20192f')
      glow(135, 482, 88, '#ffb35588')
      g.restore()
    }
  }
  if (skin) {
    box(0, 0, 900, 510, '#122237')
    g.imageSmoothingEnabled = false
    paintBackdrop(g, skin)
    if (closed) box(0, 0, 900, 510, grad(0, 510, '#050821bb', '#03051644'))
  } else room()
  table()
  if (skin) paintTable(g, skin)
  else {
    // Place the emblem inside the brass rim before applying the room lighting.
    if (logo?.naturalWidth) {
      g.imageSmoothingEnabled = true
      g.imageSmoothingQuality = 'high'
      g.drawImage(logo, 398, 241, 104, 84)
    }
    plants()
  }
  if (!day) {
    box(0, 0, 900, 510, grad(0, 510, '#10245327', '#09123d92', '#040d2cc4'))
    if (!closed && !skin) {
      glow(567, 61, 144, '#6fddff5b')
      poly(
        [
          [540, 70],
          [596, 70],
          [565, 389],
          [180, 402],
        ],
        '#85c9ff0d'
      )
    }
  }
  const vignette = g.createRadialGradient(450, 250, 200, 450, 250, 585)
  vignette.addColorStop(0, '#10142600')
  vignette.addColorStop(1, '#0c0b2399')
  box(0, 0, 900, 510, vignette)
}
