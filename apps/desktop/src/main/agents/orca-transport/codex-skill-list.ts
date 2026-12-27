// Orca 1.4.321 · codex/structured/catalog/codex-skill-list.ts · MIT
import type { AvailableSkillItem } from '../../../shared/types.js'
import { isProviderRecord as isRecord } from './provider-json-record.js'

function stringField(value: unknown, key: string): string | undefined {
  const field = isRecord(value) ? value[key] : undefined
  return typeof field === 'string' && field.length > 0 ? field : undefined
}

function arrayField(value: unknown, key: string): unknown[] {
  const field = isRecord(value) ? value[key] : undefined
  return Array.isArray(field) ? field : []
}

export function codexSkillRows(answer: unknown, cwd: string, disabledPaths?: string[]): AvailableSkillItem[] {
  const entries = arrayField(answer, 'data')
  return entrySkillRows(
    entries.find((candidate) => stringField(candidate, 'cwd') === cwd) ?? entries[0], disabledPaths
  )
}

function entrySkillRows(entry: unknown, disabledPaths?: string[]): AvailableSkillItem[] {
  return arrayField(entry, 'skills').flatMap((skill): AvailableSkillItem[] => {
    const name = stringField(skill, 'name')
    const path = stringField(skill, 'path')
    if (!name || !path) return []
    if (isRecord(skill) && skill.enabled === false) {
      disabledPaths?.push(path)
      return []
    }
    const ui = isRecord(skill) ? skill.interface : undefined
    const description =
      stringField(ui, 'shortDescription') ??
      stringField(skill, 'shortDescription') ??
      stringField(skill, 'description')
    return [{ slug: name, name, path, description: description ?? name, source: 'local',
      scope: stringField(skill, 'scope'), pluginId: stringField(skill, 'pluginId'), agentType: 'codex' }]
  })
}

