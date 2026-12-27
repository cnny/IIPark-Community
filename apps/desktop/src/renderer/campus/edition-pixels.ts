import type { AvatarSpec, MeetingBody, MeetingSummary, PersonActivity } from '../../shared/company.js'
import { bossRobot } from './bossRobot.js'
import { paintSprite, type PersonPose } from './pixels.js'

// Community only plays the built-in robot's fixed sprite layers.
type Robot = typeof bossRobot & { base?: never }
type Frame = Robot['motion']['idle'][number] & { x?: number; y?: number }
export function bodyArt(spec: AvatarSpec, _nativeOnly = false): Robot | undefined {
  return spec.form === 'demonKing' ? bossRobot : undefined
}
export function replacesBody(spec: AvatarSpec) { return !!bodyArt(spec) }
export function portraitArt(_spec: AvatarSpec): undefined { return undefined }
export function bodyCanvas(_art?: Robot): [number, number, number, number] { return [40, 42, 20, 42] }
export const bodyExtent = bodyCanvas
export function portraitCanvas(_portrait?: undefined): [number, number, number, number] { return [116, 136, 58, 136] }
export function animatedDrawing(art?: Robot) { return !!art }
export function sceneBody(_art: Robot) { return true }
export function hasForeground(art?: Robot) { return !!art }
export function spriteId(_art: object) { return 0 }
export function bodyFrame(art: Robot | undefined, pose: PersonPose, t: number,
  gesture?: MeetingBody['pose'], activity?: PersonActivity): Frame | undefined {
  if (!art) return
  const motion: Record<string, Frame[]> = art.motion
  const loop = pose === 'walk' || pose === 'run' ? motion.move :
    (gesture && motion[gesture]) || (activity && motion[activity]) || motion[pose] || motion.idle
  const duration = loop.reduce((total, f) => total + f.ms, 0)
  let ms = (t * 1000 % duration + duration) % duration
  for (const frame of loop) {
    if (ms < frame.ms) return frame
    ms -= frame.ms
  }
  return loop[0]
}
export function motionDelta(_avatar: AvatarSpec | null | undefined, _t: number, dt: number, _running = false) { return dt }
export function paintBody(ctx: CanvasRenderingContext2D, art: Robot, rear: boolean, moving: boolean,
  side: boolean, dir: number, _eyes: string, frame?: Frame, _t?: number,
  foreground?: ((target?: CanvasRenderingContext2D) => void)[], ..._pose: unknown[]) {
  const view = rear ? 'back' : side || moving ? 'side' : 'draw'
  ctx.save()
  if (moving && dir < 0) ctx.scale(-1, 1)
  ctx.translate(-20, -42)
  for (const op of (frame ?? art)[view]) {
    if (op[0] === 'pixels') paintSprite(ctx, op)
    else {
      const [, source, x, y, index] = op
      ctx.save()
      ctx.translate(x, y)
      paintSprite(ctx, art[source][index])
      ctx.restore()
    }
  }
  const beat = frame ? art.motion.type.indexOf(frame) : -1
  if (beat >= 0) {
    const transform = ctx.getTransform()
    const hands = (target = ctx) => {
      target.save()
      target.setTransform(transform)
      for (const part of art.parts) {
        const { x, y } = part.timeline.frames[beat]
        target.save()
        target.translate(x, y)
        paintSprite(target, part.draw[0])
        target.restore()
      }
      target.restore()
    }
    if (foreground) foreground.push(hands)
    else hands()
  }
  ctx.restore()
}
export function drawCustomPortrait(_canvas: HTMLCanvasElement, _portrait: never, ..._pose: unknown[]) {}
export function openFloor(_ctx: CanvasRenderingContext2D, _boss: boolean) {}
export function focusOnBoss(_meeting: MeetingSummary, _botId: string) { return false }
