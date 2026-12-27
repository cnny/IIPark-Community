// Adapted from Orca 1.4.322 · orchestration (MIT, see ORCA-LICENSE).
import { readFileSync } from 'node:fs'
import type { AvailableSkillItem } from '../../shared/types.js'

export const ORCHESTRATION_SKILL: AvailableSkillItem = {
  name: '编排工作', slug: 'orchestration', source: 'local',
  description: '并行安排独立工作，续接原执行者，处理提问和汇报结果',
  path: 'iipark://skills/orchestration'
}

export function isOrchestrationSkill(skill: { slug?: string; id?: string; path?: string }) {
  return (skill.slug ?? skill.id) === ORCHESTRATION_SKILL.slug && skill.path === ORCHESTRATION_SKILL.path
}

const guide = readFileSync(new URL('../../../skills/orchestration/SKILL.md', import.meta.url), 'utf8')
const sections = guide.split('\n## ')
function instructions(role: string) {
  const section = sections.find(part => part.startsWith(role + '\n'))
  if (!section) throw new Error('Missing orchestration instructions for ' + role)
  return section.slice(role.length).trim()
}

// Use only the instructions for this role. Do not put the whole guide into every turn.
export const conversationGuide = instructions('Conversation')
export const workerGuide = instructions('Worker')
export const ORCHESTRATION_REQUEST =
  'Use the built-in IIPark orchestration skill for your role. Continue related work in its original conversation. ' +
  'Parallelize independent outcomes, use only the available tools, and report evidence naturally. Do not run an external Orca CLI.'
