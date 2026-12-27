import type { PixelSprite } from './pixels.js'

// A complete 40 × 42 makeup drawing. The saved form points here so a reset
// restores the factory design without copying its frames into every campus.
type View = 'draw' | 'side' | 'back'
type Layer = ['use', View, number, number, number, number] | PixelSprite
type Frame = { ms: number; draw: Layer[]; side: Layer[]; back: Layer[] }

const enamel = [
  '#070c21', '#162645', '#104454', '#087478', '#10aaa0', '#5ce6bf', '#b9ffe4', '#f3fffa',
  '#be531e', '#ff8916', '#ffc324', '#fff5a1', '#31c9ff', '#9effff', '#7298b4', '#384965'
]
function pixels(x: number, y: number, rows: string[]): PixelSprite {
  return ['pixels', enamel, [...Array<string>(y).fill('.'), ...rows.map(row => '.'.repeat(x) + row)]]
}

const mirror = (row: string) => [...row].reverse().join('')
const pair = (rows: string[]) => rows.map(row => row + mirror(row))

// The twin towers are part of the pressure hull. The underside ends in a
// single thrust nozzle, with clear air between the shell and both grippers.
const towers = [
  '....000..000.....',
  '....07600660....0',
  '...0766666650..0b',
  '...0655555540009a',
  '...0655555430a09a',
  '...00555554309aaa',
  '....0655554308999',
  '....0655543000000'
]
const rim = [
  '....0554300666666',
  '...00430677555555',
  '...03467555555555',
  '..005655544333333',
  '.0065543300000000'
]
const face = [
  '.0554300111111111',
  '00433011110000000',
  '0c002011000000000',
  '0d040010000000000',
  '0c030000000000000',
  '04030000000000000',
  '03030000000000000',
  '00302000000000000',
  '.0023400000000000',
  '...03553000000000'
]
const keel = [
  '....0356654443333',
  '.....034555555520',
  '......0234445520a',
  '.......0023333209',
  '.........00022220',
  '............00000'
]
const front = pixels(3, 2, pair([...towers, ...rim, ...face, ...keel]))
const rear = pixels(3, 2, pair([...towers, ...rim,
  '.0554303333333333',
  '00433024444444333',
  '0c002045555530000',
  '0d04034444430feee',
  '0c03034333320f000',
  '040303430002010ee',
  '03030343333201000',
  '003020343332010ee',
  '.002340333330f000',
  '...03553000000fff',
  '....0356554443000',
  '.....034555554333',
  '......02344333333',
  '.......0023322222',
  '.........00022222',
  '............00000'
]))

// Right-facing three-quarter view. The near fan, aft cooling fins and the
// foreshortened far tower stay visible when the visor turns to the monitor.
const side = pixels(4, 2, [
  '......000..000..........00.00...',
  '......07600660......00..06060...',
  '.....0766666650....0bb00555540..',
  '.....0655555540.0009aa03555430..',
  '.....06555554300a009aa0a355430..',
  '.....005555543009aaaaaa9054300..',
  '......0655543300899999980430....',
  '......0655433000000000000300....',
  '.....00554300666666666666550....',
  '....0444306775555555555555550...',
  '...034330655555555555555444540..',
  '..033220655554443333333333335400',
  '..032000044433000000000000000540',
  '.0203555403300111111111111110040',
  '.0034676540001111000000000000000',
  '.0346300354011100000000000000000',
  '003540dc034011000000000000000000',
  '0c3540cd034010000000000000000000',
  '0c344000034000000000000000000000',
  '00334444332000000000000000000000',
  '.002333332020000000000000000000.',
  '..00022220043000000000000000000.',
  '....00000335540000000000000000..',
  '.....023333456654444333333350...',
  '......0233334455555555555200....',
  '.......002333334444455520a0.....',
  '.........00222233333332090......',
  '...........00002222222200.......',
  '...............00000000.........'
])

const pincer = [
  '..00000..',
  '.0655540.',
  '06544a430',
  '054499430',
  '034444320',
  '.0322230.',
  '.00efe00.',
  '06e000e60',
  '0ef0.0fe0',
  '.0e0.0e0.',
  '..00.00..'
]
const claw = pixels(0, 25, pincer)
const other = pixels(31, 25, pincer.map(mirror))
const nozzle = pixels(12, 29, [
  '..000000000000..',
  '.0feffffffffff0.',
  '.0f11f1111f1110.',
  '..0ccddddddcc0..',
  '...0000000000...'
])
const plume = pixels(15, 34, [
  '4cdd77ddc4',
  '.cdd77ddc.',
  '.4cddddc4.',
  '..4cddc4..',
  '....cc....'
])
const glow = pixels(13, 16, [
  '.aa........aa.',
  'abb9......9bba',
  'aaa9......9aaa',
  'aaa9......9aaa',
  'aaa9......9aaa',
  '.99........99.'
])
const profileGlow = pixels(21, 16, [
  '.aa......a.',
  'abb9....9ba',
  'aaa9....9aa',
  'aaa9....9aa',
  'aaa9....9aa',
  '.99......9.'
])
const vent = pixels(18, 19, ['cccc', '....', 'dddd'])

// Keep each layer addressable by the makeup artist's "use" instruction.
const views = {
  draw: [plume, nozzle, claw, front, glow, other],
  side: [plume, nozzle, claw, side, profileGlow, other],
  back: [plume, nozzle, claw, rear, vent, other]
}

type Look = 'blink' | 'smile' | 'focus' | 'talk'
function display(profile: boolean, look: Look, lift: number) {
  const left = profile ? 21 : 13
  const width = profile ? 7 : 10
  const rows = look === 'blink' ? ['aaaa']
    : look === 'smile' ? ['.aa.', 'abba', 'a..a']
    : look === 'focus' ? ['aaaa', '9bb9', '.99.']
    : ['.aa.', '9bb9', '9aa9', '9aa9', '.99.']
  return pixels(left, (look === 'blink' ? 19 : 17) - lift, rows.map(row => row + '.'.repeat(width - row.length) + row))
}

interface Pose {
  lift?: number
  jet?: number
  drift?: number
  reach?: number
  look?: Look
  thrust?: number
  typing?: boolean
}
function frame(ms: number, { lift = 0, jet = 0, drift = 0, reach = 0, look, thrust = 0, typing = false }: Pose = {}): Frame {
  function draw(view: View): Layer[] {
    const profile = view === 'side'
    const use = (index: number, x = 0, y = 0): Layer => ['use', view, x, y - lift, index, index + 1]
    const engine = profile ? -1 : 0
    const layers = [use(0, engine - thrust, jet), use(1, engine)]
    if (!typing) layers.push(use(2, profile ? 3 + thrust : 0, drift))
    layers.push(use(3), look && view !== 'back' ? display(profile, look, lift) : use(4))
    if (!typing) layers.push(use(5, profile && !reach ? -1 - thrust : 0, -drift - reach))
    if (jet > 0) layers.unshift(use(0, engine))
    if (profile && thrust) layers.push(pixels(0, 20 - lift, [
      '.4ccdd', '...44c', thrust > 1 ? 'ccddd' : '..4cd'
    ]))
    if (look === 'talk' && view !== 'back') {
      layers.push(pixels(profile ? 25 : 18, 22 - lift, ['.aa.', 'aaaa']))
    }
    return layers
  }
  return { ms, draw: draw('draw'), side: draw('side'), back: draw('back') }
}

const wave = [
  frame(90, { reach: 3 }), frame(120, { lift: 1, reach: 7, look: 'smile' }),
  frame(100, { lift: 1, reach: 5, look: 'smile' }), frame(110, { reach: 7, look: 'smile' }),
  frame(80, { reach: 3 })
]
const focus = [frame(460, { look: 'focus' }), frame(380, { lift: 1, drift: 1, look: 'focus' })]
const talk = [frame(130, { look: 'talk' }), frame(90), frame(110, { lift: 1, look: 'talk' }), frame(190, { lift: 1 })]

// At the desk the same grippers fly forward, tapping alternate keys above
// the desktop. Both front parts use the exact beat of the typing frames.
const typing = [0, 1, 2, 3].map(i => frame(140, {
  typing: true, lift: i < 2 ? 0 : 1, look: i < 2 ? 'focus' : undefined
}))
const grippers = [0, 1].map(i => ({
  id: i ? 'right-claw' : 'left-claw', layer: 'front' as const, on: ['type'],
  draw: [pixels(0, 0, i ? pincer.map(mirror) : pincer)],
  timeline: {
    frames: [0, 1, 2, 3, 4].map(beat => ({
      at: beat * 0.14, ease: 'step' as const, x: 21 + 9 * i + (beat % 4 >= 2 ? 1 : 0),
      y: 27 - 4 * i - (beat % 2 === i ? 0 : 3)
    }))
  }
}))

export const bossRobot = {
  name: '大魔王',
  ...views,
  parts: grippers,
  motion: {
    idle: [
      frame(480), frame(260, { jet: 1, drift: 1 }), frame(420, { lift: 1, drift: 1 }),
      frame(320, { lift: 2 }), frame(380, { lift: 1, drift: -1 }), frame(330, { drift: -1 }),
      frame(110, { look: 'blink' }), frame(290, { jet: 1 })
    ],
    move: [
      frame(110, { thrust: 1, jet: 1 }), frame(110, { thrust: 2, lift: 1, jet: 2 }),
      frame(130, { thrust: 2, lift: 2, drift: 1 }), frame(130, { thrust: 1, lift: 1, drift: 1 })
    ],
    type: typing,
    wave, raise: wave, approve: wave, think: focus, thinking: focus, speaking: talk, whisper: talk,
    nod: [frame(190, { lift: 2 }), frame(170, { look: 'blink', jet: -1 })]
  }
}
