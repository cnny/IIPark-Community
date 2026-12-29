// Adapted from Orca 1.4.322 · orchestration (MIT, see ORCA-LICENSE).
import { readFileSync } from 'node:fs'
import type { AvailableSkillItem } from '../../shared/types.js'

export const ORCHESTRATION_SKILL: AvailableSkillItem = {
  name: '编排工作', slug: 'orchestration', source: 'local',
  description: '优先续接原执行者，默认单执行者推进，处理提问和汇报结果',
  path: 'iipark://skills/orchestration'
}

export function isOrchestrationSkill(skill: { slug?: string; id?: string; path?: string }) {
  return (skill.slug ?? skill.id) === ORCHESTRATION_SKILL.slug && skill.path === ORCHESTRATION_SKILL.path
}

export function parseOrchestrationGuide(raw: string): {
  conversationGuide: string
  workerGuide: string
  officeLearnGuide: string
} {
  const normalized = raw.replace(/\r\n?/g, '\n')
  const sections = normalized.split('\n## ')
  const readSection = (role: string) => {
    const section = sections.find(part => part.startsWith(role + '\n'))
    if (!section) throw new Error('Missing orchestration instructions for ' + role)
    return section.slice(role.length).trim()
  }

  const rawConversation = readSection('Conversation')
  const worker = readSection('Worker')

  const markerMatch = /<!--\s*office_learn:start\s*-->([\s\S]*?)<!--\s*office_learn:end\s*-->/.exec(rawConversation)
  const learn = markerMatch?.[1]
    ? markerMatch[1].trim()
    : rawConversation
        .split(/\n[ \t]*\n+/)
        .map(part => part.trim())
        .find(part => part.includes('office_learn'))
  if (!learn) throw new Error('Missing orchestration paragraph for office_learn')

  const conversation = rawConversation
    .replace(/^[ \t]*<!--\s*office_learn:(?:start|end)\s*-->[ \t]*\n?/gm, '')
    .trim()

  return {
    conversationGuide: conversation,
    workerGuide: worker,
    officeLearnGuide: learn
  }
}

const guide = readFileSync(new URL('../../../skills/orchestration/SKILL.md', import.meta.url), 'utf8')
// Use only the instructions for this role. Do not put the whole guide into every turn.
export const { conversationGuide, workerGuide, officeLearnGuide } = parseOrchestrationGuide(guide)

/**
 * Static note appended only for intermediate workers (`0 < currentDepth < maxDepth`)
 * whose MCP tool surface includes parent subagent controls, keeping guidance aligned
 * with exposed tools without breaking prompt-cache stability.
 */
export const INTERMEDIATE_WORKER_DELEGATION_NOTE =
  'When your assigned task explicitly calls for nested delegation, you may use your available subagent tools ' +
  '(subagent_spawn, subagent_wait, subagent_reply, subagent_read, subagent_send, subagent_stop, subagent_release) ' +
  'and must settle all child subagents before calling subagent_report_done.'

export function buildWorkerGuidance(options?: { canSpawnSubagents?: boolean }): string {
  return options?.canSpawnSubagents
    ? `${workerGuide}\n\n${INTERMEDIATE_WORKER_DELEGATION_NOTE}`
    : workerGuide
}

export const ORCHESTRATION_REQUEST =
  'Use the built-in IIPark orchestration skill for your role. Continue related work in its original conversation first, ' +
  'default to a single worker per repository task (spawning multiple only for distinct repositories, explicit parallel requests, or clearly disjoint slices), ' +
  'use only the available tools, and report evidence naturally. Do not run an external Orca CLI.'
