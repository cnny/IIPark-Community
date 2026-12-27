import type { Message } from '@iipark/protocol'
import type { AgentKind } from '../../shared/types.js'

export interface RequirementGroupMessageLike {
  id: string
  seq?: number
  authorType: 'human' | 'agent' | 'system'
  authorUserId?: string | null
  authorDisplayName?: string | null
  agentKind?: AgentKind | null
  invokedByUserId?: string | null
  invokedByDisplayName?: string | null
  compactSummary?: string | null
  content: string
  metadata?: Message['metadata']
  messageKind?: 'chat' | 'status_transition' | 'workflow_card' | 'bot_reply' | 'system' | string
  mentionedUserIds?: string[]
  createdAt?: string
}

function tryParseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function tryParseOuterBraces(text: string): Record<string, unknown> | null {
  const first = text.indexOf('{')
  const last = text.lastIndexOf('}')
  if (first === -1 || last <= first) return null
  return tryParseJsonObject(text.slice(first, last + 1))
}

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  // 1. Direct JSON.parse first so fenced markdown code blocks inside JSON string values never hijack parsing.
  const direct = tryParseJsonObject(trimmed)
  if (direct) return direct

  // 2. Whole-output anchored outer fence (```json ... ```)
  const wholeFence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/i.exec(trimmed)
  if (wholeFence) {
    const inner = wholeFence[1]!.trim()
    const parsed = tryParseJsonObject(inner) ?? tryParseOuterBraces(inner)
    if (parsed) return parsed
  }

  // 3. Outermost `{ ... }` slice in the raw text (e.g. prose around raw JSON with embedded fences)
  const outer = tryParseOuterBraces(trimmed)
  if (outer) return outer

  // 4. Scan all fenced blocks (`matchAll`) and return the first valid JSON object
  for (const match of trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const block = match[1]!.trim()
    const parsed = tryParseJsonObject(block) ?? tryParseOuterBraces(block)
    if (parsed) return parsed
  }

  return null
}
