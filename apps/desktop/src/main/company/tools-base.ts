import { uiError } from '../ui-error.js'
import { isDeepStrictEqual } from 'node:util'
import { redactSecretsInText } from '@iipark/protocol'
import { z } from 'zod'
import {
  DEFAULT_BOSS_AVATAR,
  LEGACY_BOSS_AVATAR,
  SECRETARY_PRESETS,
  type AvatarSpec,
  type CompanyCommand,
  type EmployeeProfile,
  type EmployeeWorkPatch,
  type SecretaryProfile
} from '../../shared/company.js'
import type { EmployeeConfig } from '../../shared/employees.js'
import { isSafeLearnedText } from './soul.js'

export const employeePersonaSchema = z.object({
  age: z.number().int().min(18).max(99),
  gender: z.enum(['male', 'female', 'nonbinary']),
  personality: z.string().trim().min(1).max(100).refine(isSafeLearnedText)
}).strict()

export function applySecretaryChoice(
  draft: Pick<SecretaryProfile, 'name' | 'avatar' | 'presetId' | 'persona'>,
  patch: Pick<Extract<CompanyCommand, { action: 'secretary_profile' }>, 'presetId' | 'personality'>,
  zh = true
) {
  if (patch.presetId === undefined && patch.personality === undefined) return
  if (patch.presetId !== undefined && draft.presetId !== null) {
    throw uiError('selected', new Error(zh ? '已选择秘书，不能再次选择。' : 'A secretary has already been selected.'))
  }
  const preset = SECRETARY_PRESETS.find(p => p.id === patch.presetId)
  if (patch.presetId !== undefined && !preset) throw uiError('secretary', new Error(zh ? '请选择有效的秘书。' : 'Invalid secretary preset.'))
  const base = preset?.persona ?? draft.persona ?? SECRETARY_PRESETS[0].persona
  const result = employeePersonaSchema.safeParse({
    ...base, personality: patch.personality === undefined ? base.personality : patch.personality
  })
  if (!result.success) throw uiError('personality', new Error(zh ? '请用 1–100 个字描述性格，避免敏感信息或操作指令。' : 'Describe a personality in 1–100 characters without secrets or commands.'))
  if (preset) {
    draft.presetId = preset.id
    draft.name = zh ? preset.name.zh : preset.name.en
    draft.avatar = structuredClone(preset.avatar)
  }
  draft.persona = result.data
}

// Only use these with the respective local validation result. Edition-specific
// restrictions and messages supplied by other sources must pass through unchanged.
export function appearanceError(text: string) {
  const error = new Error(text)
  if (/^(Invalid (avatar (object|form)|skin index|hair (specification|style|color)|outfit (specification|style|color)|accessory|hat)|Unsupported avatar version)$/.test(text)) {
    return uiError('invalidAvatar', error)
  }
  if (['Desk props must be an array', 'Invalid desk prop entry', 'Unknown desk prop kind'].includes(text)) {
    return uiError('props', error)
  }
  const limit = /^At most (\d+) desk props are allowed$/.exec(text)
  if (limit) return uiError('propsLimit', error, limit[1])
  const kind = /^Invalid (?:slot|variant) for prop (.+)$/.exec(text)
  if (kind) return uiError('propsKind', error, kind[1])
  const slot = /^Duplicate desk prop slot (.+)$/.exec(text)
  return slot ? uiError('propsSlot', error, slot[1]) : error
}

export function workProfileError(text: string) {
  const error = new Error(text)
  if (text === 'name must be 1–24 characters') return uiError('employeeName', error)
  if (text === 'title must be 1–24 characters') return uiError('title', error)
  if (text === 'purpose exceeds 1000 characters') return uiError('purpose', error)
  return /^(name|title|purpose) contains sensitive values$/.test(text) ? uiError('employeeSecret', error) : error
}

export const MAX_DESK_PROPS = 4 as const

// Older campuses saved the full default doll. Keep any customized looks intact.
export function resolveBossAvatar(saved?: AvatarSpec): AvatarSpec {
  return !saved || isDeepStrictEqual(saved, LEGACY_BOSS_AVATAR) ? structuredClone(DEFAULT_BOSS_AVATAR) : saved
}

export function validateShortLabel(value: string, label: string): { ok: true; text: string } | { ok: false; error: string } {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 24) return { ok: false, error: `${label} must be 1–24 characters` }
  if (redactSecretsInText(trimmed) !== trimmed) return { ok: false, error: `${label} contains sensitive values` }
  return { ok: true, text: trimmed }
}

// Both editions edit a draft. The caller commits it only after all edits succeed.
export function applyEmployeeWorkPatch(
  draft: EmployeeProfile,
  patch: EmployeeWorkPatch,
  validateConfig?: (config: EmployeeConfig) => EmployeeConfig
): { ok: true } | { ok: false; error: string } {
  for (const field of ['name', 'title'] as const) {
    const value = patch[field]
    if (value === undefined) continue
    const check = validateShortLabel(value, field)
    if (!check.ok) return check
    if (field === 'title' && draft.awaitingProfile && draft.title !== check.text) draft.awaitingProfile = 'persona'
    draft[field] = check.text
  }
  if (patch.purpose !== undefined) {
    const text = patch.purpose.trim()
    if (text.length > 1000) return { ok: false, error: 'purpose exceeds 1000 characters' }
    if (redactSecretsInText(text) !== text) return { ok: false, error: 'purpose contains sensitive values' }
    if (text) draft.purpose = text
    else delete draft.purpose
  }
  if (patch.config === null) delete draft.config
  else if (patch.config !== undefined) draft.config = validateConfig?.(patch.config) ?? structuredClone(patch.config)
  return { ok: true }
}
