import { avatarKeys, readAvatarFields, attends, propRestriction, type PropOptions } from './edition-validation.js'
import type { DispatchMountSpec, EmployeeState } from './employees.js'
import {
  COMPANY_CATALOG,
  MEETING_ROOM_ID,
  type AccessoryId,
  type ActorActivity,
  type AgentModelSelection,
  type AvatarSpec,
  type DeskProp,
  type EscalationItem,
  type HairStyle,
  type HatId,
  type MeetingSummary,
  type OutfitStyle,
  type PaletteKey,
  type PropKind,
  type PropSlot,
  type QuickCandidate,
  type RoomId,
  type SecretaryThread,
  type TaskSummary,
  type ToolClass
} from './company.js'

const surnames = [...'林沈苏顾白江夏程宋陆陈许安余柳黎温季周简']
const givenNames = [...'星云舟鹿晴雨言可禾木青初竹辰时月宁知南橙']
const pick = <T>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)]!

export function quickCandidate(people: readonly { name: string; avatar: AvatarSpec }[]): QuickCandidate {
  const names = new Set(people.map(p => p.name))
  let name = pick(surnames) + pick(givenNames)
  if (names.has(name)) {
    const stem = name + pick(givenNames)
    name = stem
    for (let i = 2; names.has(name); i++) name = stem + i
  }
  return { id: crypto.randomUUID(), name, avatar: randomAvatar(people.map(p => p.avatar)) }
}

export function randomAvatar(others: readonly AvatarSpec[]): AvatarSpec {
  const catalog = COMPANY_CATALOG
  const head = (a: AvatarSpec) => [a.hair.style, a.hair.color, a.hat,
    a.accessory === 'glasses' || a.accessory === 'phones' ? a.accessory : null].join('/')
  const taken = new Set(others.map(head))
  const avatar: AvatarSpec = {
    v: 1, skin: Math.floor(Math.random() * catalog.skins),
    hair: { style: pick(catalog.hair), color: pick(catalog.palette) },
    outfit: { style: pick(catalog.outfit), color: pick(catalog.palette) },
    accessory: pick([...catalog.accessory, null]), hat: pick([null, null, 'beanie', 'cap'] as const)
  }
  if (taken.has(head(avatar))) {
    const options = []
    for (const style of catalog.hair) for (const color of catalog.palette) {
      for (const hat of [null, 'beanie', 'cap'] as const) for (const accessory of [null, 'glasses', 'phones'] as const) {
        const alternate = { ...avatar, hair: { style, color }, hat, accessory }
        if (!taken.has(head(alternate))) options.push(alternate)
      }
    }
    if (options.length) return pick(options)
  }
  return avatar
}

export function isEmptySecretaryThread(thread: SecretaryThread): boolean {
  return !thread.messages.length && !thread.cards.length && !thread.linkedTaskIds.length
}

// A newly copied config or a later reply must never count as a user choice.
export function lastSecretaryChoice(threads: Iterable<SecretaryThread>) {
  let last: SecretaryThread['modelChoice']
  for (const { modelChoice } of threads) {
    if (modelChoice && modelChoice.order > (last?.order ?? 0)) last = modelChoice
  }
  return last
}

export function sameModelSelection(a?: AgentModelSelection | null, b?: AgentModelSelection | null) {
  if (!a || !b) return !a && !b
  return a.agentType === b.agentType && a.modelId === b.modelId &&
    a.reasoningEffort === b.reasoningEffort && a.serviceTier === b.serviceTier
}

export const RATE_LIMIT_RE = /rate.?limit|429|quota|usage.?limit|too many requests|额度|限流/i

const TOOL_EDIT_RE = /edit|write|patch|apply|create_file|file_change/i
const TOOL_READ_RE = /read|view|grep|search|glob|list|find|open/i
const TOOL_SHELL_RE = /shell|bash|exec|command|terminal|run/i
const TOOL_BROWSE_RE = /browser|web|fetch|http|navigate/i

const HAIR_SET = new Set<string>(COMPANY_CATALOG.hair)
const OUTFIT_SET = new Set<string>(COMPANY_CATALOG.outfit)
const ACCESSORY_SET = new Set<string>(COMPANY_CATALOG.accessory)
const HAT_SET = new Set<string>(COMPANY_CATALOG.hat)
const PALETTE_SET = new Set<string>(COMPANY_CATALOG.palette)

const AVATAR_KEYS = new Set(['v', 'skin', 'hair', 'outfit', 'accessory', 'hat', 'form', ...avatarKeys])
const LAYER_KEYS = new Set(['style', 'color'])
const PROP_KEYS = new Set(['kind', 'slot', 'variant'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: Set<string>): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false
  }
  return true
}

export function classifyTool(name?: string | null, kind?: string | null): ToolClass {
  // Native tool kinds take precedence over ambiguous names such as webSearch.
  switch (kind) {
    case 'webSearch': case 'fetch': return 'browse'
    case 'fileChange': case 'edit': case 'delete': case 'move': return 'edit'
    case 'commandExecution': case 'execute': return 'shell'
    case 'imageView': case 'read': case 'search': return 'read'
  }
  const probe = `${name ?? ''} ${kind ?? ''}`.trim()
  if (!probe) return 'other'
  if (TOOL_EDIT_RE.test(probe)) return 'edit'
  if (TOOL_READ_RE.test(probe)) return 'read'
  if (TOOL_SHELL_RE.test(probe)) return 'shell'
  if (TOOL_BROWSE_RE.test(probe)) return 'browse'
  return 'other'
}

export function activityForTool(tool: ToolClass): ActorActivity {
  switch (tool) {
    case 'edit':
      return 'typing'
    case 'read':
      return 'reading'
    case 'shell':
      return 'terminal'
    case 'browse':
      return 'browsing'
    default:
      return 'typing'
  }
}

export function audienceIds(item: EscalationItem): string[] {
  return [item.id]
}

export function activityForState(state: EmployeeState): ActorActivity {
  switch (state) {
    case 'queued':
      return 'queued'
    case 'running':
      return 'typing'
    case 'approval':
      return 'knocking'
    case 'waiting':
      return 'waiting_reply'
    case 'interrupted':
      return 'blocked'
    case 'cancelled':
    case 'idle':
    case 'delivered':
    case 'completed':
      return 'idle'
  }
}

export function validateAvatar(
  input: unknown
): { ok: true; avatar: AvatarSpec } | { ok: false; error: string } {
  if (!isRecord(input) || !hasOnlyKeys(input, AVATAR_KEYS)) {
    return { ok: false, error: 'Invalid avatar object' }
  }
  if (input.v !== 1) return { ok: false, error: 'Unsupported avatar version' }
  if (input.form !== undefined && input.form !== 'demonKing') {
    return { ok: false, error: 'Invalid avatar form' }
  }
  if (
    typeof input.skin !== 'number' ||
    !Number.isInteger(input.skin) ||
    input.skin < 0 ||
    input.skin >= COMPANY_CATALOG.skins
  ) {
    return { ok: false, error: 'Invalid skin index' }
  }
  if (!isRecord(input.hair) || !hasOnlyKeys(input.hair, LAYER_KEYS)) {
    return { ok: false, error: 'Invalid hair specification' }
  }
  if (typeof input.hair.style !== 'string' || !HAIR_SET.has(input.hair.style)) {
    return { ok: false, error: 'Invalid hair style' }
  }
  if (typeof input.hair.color !== 'string' || !PALETTE_SET.has(input.hair.color)) {
    return { ok: false, error: 'Invalid hair color' }
  }
  if (!isRecord(input.outfit) || !hasOnlyKeys(input.outfit, LAYER_KEYS)) {
    return { ok: false, error: 'Invalid outfit specification' }
  }
  if (typeof input.outfit.style !== 'string' || !OUTFIT_SET.has(input.outfit.style)) {
    return { ok: false, error: 'Invalid outfit style' }
  }
  if (typeof input.outfit.color !== 'string' || !PALETTE_SET.has(input.outfit.color)) {
    return { ok: false, error: 'Invalid outfit color' }
  }
  if (
    input.accessory !== null &&
    (typeof input.accessory !== 'string' || !ACCESSORY_SET.has(input.accessory))
  ) {
    return { ok: false, error: 'Invalid accessory' }
  }
  if (input.hat !== null && (typeof input.hat !== 'string' || !HAT_SET.has(input.hat))) {
    return { ok: false, error: 'Invalid hat' }
  }
  const extra = readAvatarFields(input)
  if (!extra.ok) return extra
  return {
    ok: true,
    avatar: {
      ...extra.fields,
      v: 1,
      skin: input.skin,
      hair: {
        style: input.hair.style as HairStyle,
        color: input.hair.color as PaletteKey
      },
      outfit: {
        style: input.outfit.style as OutfitStyle,
        color: input.outfit.color as PaletteKey
      },
      accessory: input.accessory as AccessoryId | null,
      hat: input.hat as HatId | null,
      ...(input.form && { form: input.form })
    }
  }
}

export function validateDeskProps(
  input: unknown,
  options?: { maxProps?: number } & PropOptions
): { ok: true; props: DeskProp[] } | { ok: false; error: string } {
  const maxProps = options?.maxProps ?? 4
  if (!Array.isArray(input)) return { ok: false, error: 'Desk props must be an array' }
  if (input.length > maxProps) return { ok: false, error: `At most ${maxProps} desk props are allowed` }

  const usedSlots = new Set<PropSlot>()
  const normalized: DeskProp[] = []

  for (const item of input) {
    if (!isRecord(item) || !hasOnlyKeys(item, PROP_KEYS)) {
      return { ok: false, error: 'Invalid desk prop entry' }
    }
    if (typeof item.kind !== 'string' || !Object.prototype.hasOwnProperty.call(COMPANY_CATALOG.props, item.kind)) {
      return { ok: false, error: 'Unknown desk prop kind' }
    }
    const kind = item.kind as PropKind
    const spec = COMPANY_CATALOG.props[kind]
    if (typeof item.slot !== 'string' || !(spec.slots as readonly string[]).includes(item.slot)) {
      return { ok: false, error: `Invalid slot for prop ${kind}` }
    }
    const slot = item.slot as PropSlot
    if (usedSlots.has(slot)) {
      return { ok: false, error: `Duplicate desk prop slot ${slot}` }
    }
    usedSlots.add(slot)

    const variant = item.variant === undefined ? 0 : item.variant
    if (typeof variant !== 'number' || !Number.isInteger(variant) || variant < 0 || variant >= spec.variants) {
      return { ok: false, error: `Invalid variant for prop ${kind}` }
    }
    const error = propRestriction(kind, spec, options)
    if (error) return { ok: false, error }
    normalized.push({ kind, slot, variant })
  }

  return { ok: true, props: normalized }
}

/** Derives ordered, deduplicated project IDs from an authoritative mounts array. */
export function mountProjectIds(mounts?: readonly { projectId: string }[] | null): string[] {
  if (!mounts?.length) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of mounts) {
    const id = typeof item?.projectId === 'string' ? item.projectId.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

/** Normalizes per-project dispatch mounts, preserving order and deduplicating by projectId. */
export function normalizeDispatchMounts(
  mounts?: readonly DispatchMountSpec[] | null,
  max?: number
): DispatchMountSpec[] {
  if (!mounts?.length) return []
  const seen = new Set<string>()
  const result: DispatchMountSpec[] = []
  for (const item of mounts) {
    if (!item || typeof item.projectId !== 'string') continue
    const projectId = item.projectId.trim()
    if (!projectId || seen.has(projectId)) continue
    const access = item.access === 'write' ? 'write' : 'read'
    seen.add(projectId)
    result.push({ projectId, access })
    if (max !== undefined && result.length >= max) break
  }
  return result
}

/** An attendee only has one physical location. The room the boss is visiting
 * gathers everyone. Otherwise reception wins, then a live turn, then a queued turn.
 * Concurrent turns of the same kind follow the most recently updated meeting. */
export function botMeetingPresence(
  botId: string,
  meetings: readonly MeetingSummary[],
  viewedRoomId?: RoomId,
  visitingBoss = false
): RoomId | undefined {
  let speaking: MeetingSummary | undefined
  let queued: MeetingSummary | undefined
  let invited: MeetingSummary | undefined
  for (const meeting of meetings) {
    if (meeting.archived || !meeting.roomId || !meeting.participantIds.includes(botId)) continue
    if (meeting.roomId === viewedRoomId) return meeting.roomId
    if (visitingBoss || meeting.status !== 'active') continue
    if (meeting.activeSpeakerIds.includes(botId)) {
      if (!speaking || meeting.updatedAt > speaking.updatedAt) speaking = meeting
    } else if (meeting.queuedSpeakerIds.includes(botId)) {
      if (!queued || meeting.updatedAt > queued.updatedAt) queued = meeting
    } else if ((meeting.roomId === MEETING_ROOM_ID || attends(meeting)) && (!invited || meeting.updatedAt > invited.updatedAt)) {
      invited = meeting
    }
  }
  return speaking?.roomId ?? queued?.roomId ?? invited?.roomId ?? undefined
}

export function isWorkingTask({ state }: TaskSummary): boolean {
  return state === 'running'
}
