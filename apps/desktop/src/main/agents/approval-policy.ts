import type { LocalMessageBlock } from '../../shared/types.js'

export type HumanOnlyApprovalReason =
  | 'computer_use'
  | 'destructive_knowledge'
  | 'permission_escalation'
  | 'interactive_form'

type ApprovalBlock = Extract<LocalMessageBlock, { type: 'approval' }>

const MAX_TRACKED_APPROVALS = 4096
const humanOnlyRegistry = new Map<string, HumanOnlyApprovalReason>()

/**
 * Registers a live approval ID as strictly human-only so coordinator
 * `subagent_approve_once` can never approve Computer Use, destructive
 * knowledge mutations, permission escalations, or interactive forms.
 */
export function markHumanOnlyApproval(approvalId: string, reason: HumanOnlyApprovalReason): void {
  if (!approvalId) return
  if (humanOnlyRegistry.size >= MAX_TRACKED_APPROVALS) {
    const oldest = humanOnlyRegistry.keys().next().value
    if (oldest !== undefined) humanOnlyRegistry.delete(oldest)
  }
  humanOnlyRegistry.set(approvalId, reason)
}

export function clearHumanOnlyApproval(approvalId: string): void {
  humanOnlyRegistry.delete(approvalId)
}

export function getRegisteredHumanOnlyReason(approvalId: string): HumanOnlyApprovalReason | null {
  return humanOnlyRegistry.get(approvalId) ?? null
}

const COMPUTER_USE_RE =
  /(?:\biipark[-_]computer\b|\bcomputer_(?:screenshot|click|double_click|right_click|move|drag|scroll|type|key|press|hotkey|apps|windows|focus|open|launch|snapshot|ui_tree)\b)/i
const DESTRUCTIVE_KNOWLEDGE_RE =
  /(?:\b(?:remove|delete)_(?:memory|skill)\b|\biipark[-_](?:memory|skill)\b[^a-z0-9]*(?:remove|delete)\b)/i
const PERMISSION_ESCALATION_RE =
  /(?:\bapprovePermission\b|\bexitplanmode\b|\bswitch_mode\b|\bitem\/permissions\/requestApproval\b|\bgrant\s+permissions?\b)/i

const PROMPT_NOTICE_PREFIXES = ['IIPark_Prompt:', 'IIParkPrompt:'] as const

function classifyStructuredNotice(raw: string | undefined): HumanOnlyApprovalReason | null {
  if (typeof raw !== 'string') return null
  const notice = raw.trim()
  if (!notice) return null

  if (notice.startsWith('IIPark_desktop_')) return 'computer_use'
  if (notice.startsWith('IIPark_approvePermission_')) return 'permission_escalation'

  for (const prefix of PROMPT_NOTICE_PREFIXES) {
    if (!notice.startsWith(prefix)) continue
    try {
      const parsed = JSON.parse(notice.slice(prefix.length).trim()) as { parts?: unknown }
      if (!Array.isArray(parsed?.parts)) return null
      for (const part of parsed.parts) {
        if (!part || typeof part !== 'object') continue
        if ('computer' in part) return 'computer_use'
        if ('label' in part && typeof (part as { label?: unknown }).label === 'string') {
          const label = (part as { label: string }).label
          if (label === 'desktop') return 'computer_use'
          if (label === 'approvePermission') return 'permission_escalation'
        }
      }
    } catch {
      return null
    }
    return null
  }
  return null
}

/**
 * Determines whether an approval block MUST remain human-only (never auto-approved
 * by `subagent_approve_once`), checking both the live runtime registry and
 * structural/content indicators on the approval block.
 */
export function classifyHumanOnlyApproval(
  block: Pick<ApprovalBlock, 'approvalId' | 'title' | 'titleNotice' | 'summary' | 'summaryNotice' | 'command' | 'form'>
): HumanOnlyApprovalReason | null {
  const registered = getRegisteredHumanOnlyReason(block.approvalId)
  if (registered) return registered
  if (block.form && Array.isArray(block.form.fields) && block.form.fields.length > 0) {
    return 'interactive_form'
  }
  const noticeReason =
    classifyStructuredNotice(block.titleNotice) ?? classifyStructuredNotice(block.summaryNotice)
  if (noticeReason) return noticeReason
  const haystack = [block.title, block.summary, block.command ?? ''].join('\n')
  if (COMPUTER_USE_RE.test(haystack)) return 'computer_use'
  if (DESTRUCTIVE_KNOWLEDGE_RE.test(haystack)) return 'destructive_knowledge'
  if (PERMISSION_ESCALATION_RE.test(haystack)) return 'permission_escalation'
  return null
}
