import { useLanguage, type Locale } from '../state/i18n.js'
import { actionError, useWorkError } from '../state/useLocalizedError.js'
import { captureMainMessage, displayMainMessage, displayToolTitle } from '../../shared/main-display.js'
import type { Translate } from '../../shared/i18n.js'
import { RobotPortrait } from './editionPeople.js'
import {
  Archive, ArrowDown, Check, ChevronRight, Circle, CircleDot, FileDiff, FileSearch, GitFork, Globe, ImageIcon, RotateCw,
  AudioLines, Brain, ListChecks, MessageCircleQuestion, Plug, ShieldCheck, Terminal, Timer, Video, Wrench
} from 'lucide-react'
import { memo, useCallback, createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { EmployeeWorkItem } from '../../shared/employees.js'
import type { EscalationItem, RobotTraceResult } from '../../shared/company.js'
import type { ApprovalFormValues, LocalMessage, LocalMessageBlock, LocalSession, NativeSubagent, PlanStep } from '../../shared/types.js'
import { matchesTrace, watchSession } from '../state/employeeSession.js'
import { useIIParkStore } from '../state/store.js'
import { approvalDescription, approvalLabel, approvalSummary, approvalTitle, audienceLabel } from '../state/taskDetail.js'
import { createTimeFormatter } from '../state/logic.js'
import { ApprovalForm, ApprovalIcon, approvalActionName } from './ApprovalForm.js'
import { MediaPreview } from './ResponsePreview.js'
import { ResponseResources } from './ResponseResources.js'
import { AgentText, CodePanel, FileLink, jsonData } from './AgentText.js'
import { ChatImages, ChatReferences } from './ChatComposer.js'
import { useWorkspacePanel } from './workspaceContext.js'
import { VirtualList } from './VirtualList.js'

// Keep the original component import path for work history consumers.
export { useWorkError }

type Tool = Extract<LocalMessageBlock, { type: 'tool_call' }>
type Prompt = Extract<LocalMessageBlock, { type: 'approval' | 'ask_question' }>
export type AnswerPrompt = (prompt: Prompt, optionId?: string, text?: string, optionIds?: string[], formValues?: ApprovalFormValues, childId?: string) => void

export function WorkPlan({ steps, explanation }: { steps?: PlanStep[]; explanation?: string }) {
  const { t, intlLocale } = useLanguage()
  if (!steps?.length && !explanation) return null
  return <div className="work-plan">
    <div className="work-byline"><ListChecks size={16} /><strong>{t('work.plan')}</strong>
      {!!steps?.length && <small>{t('common.done')} · <bdi dir="ltr">{steps.filter(s => s.status === 'completed').length.toLocaleString(intlLocale)} / {steps.length.toLocaleString(intlLocale)}</bdi></small>}
    </div>
    {explanation && <AgentText text={explanation} />}
    {steps?.map(step => <div className="work-step" key={step.id}>
      {step.status === 'completed' ? <Check className="mint" size={15} aria-label={t('common.done')} /> :
        step.status === 'in_progress' ? <CircleDot className="gold" size={15} aria-label={t('main.running')} /> : <Circle size={13} aria-label={t('work.pending')} />}
      <AgentText text={step.content} />
      {step.priority && <small>{t({ high: 'work.high', medium: 'work.medium', low: 'work.low' }[step.priority])}</small>}
    </div>)}
  </div>
}

// Presentation follows native tool kinds. User-facing titles and command text are never used to infer the operation.
function toolStyle(t: Translate, kind?: string) {
  switch (kind) {
    case 'commandExecution': case 'execute': return { Icon: Terminal, label: t('work.runCommand') }
    case 'subagent_collab': return { Icon: GitFork, label: t('work.collaboration') }
    case 'fileChange': case 'edit': case 'delete': case 'move': return { Icon: FileDiff, label: t('work.files') }
    case 'read': case 'search': return { Icon: FileSearch, label: t('work.lookup') }
    case 'webSearch': case 'fetch': return { Icon: Globe, label: t('work.web') }
    case 'mcpToolCall': case 'mcp': return { Icon: Plug, label: t('work.mcp') }
    case 'image_generation': return { Icon: ImageIcon, label: t('work.image') }
    case 'audio_generation': return { Icon: AudioLines, label: t('work.audio') }
    case 'video_generation': return { Icon: Video, label: t('work.video') }
    case 'review': return { Icon: ListChecks, label: t('work.review') }
    case 'think': return { Icon: Brain, label: t('campus.thinking') }
    case 'switch_mode': return { Icon: ListChecks, label: t('work.mode') }
    case 'dynamicToolCall': case 'functionCallOutput': case 'hookPrompt': return { Icon: Plug, label: t('work.extension') }
    default: return { Icon: Wrench, label: t('work.tool') }
  }
}

function duration(locale: string, ms: number) {
  const short = ms < 1000
  return (short ? ms : ms / 1000).toLocaleString(locale, {
    style: 'unit', unit: short ? 'millisecond' : 'second',
    minimumFractionDigits: short ? 0 : 1, maximumFractionDigits: short ? 0 : 1
  })
}

const ToolRow = memo(function ToolRow({ tool, inGroup, sessionId, onExpand }: {
  tool: Tool; inGroup?: boolean; sessionId?: string; onExpand?: () => void
}) {
  const { t, intlLocale, locale } = useLanguage()
  const [expanded, setExpanded] = useState(false)
  const { Icon, label } = toolStyle(t, tool.kind)
  const titleData = useMemo(() => jsonData(tool.title), [tool.title])
  const input = tool.input || (titleData ? tool.title : undefined)
  const details = !!(input || tool.output || tool.structuredOutput)
  const command = tool.kind === 'commandExecution' || tool.kind === 'execute'
  const inputIsJson = useMemo(() => Boolean(command && inGroup && input && jsonData(input)), [command, inGroup, input])
  const previewCommand = command && inGroup && input && !inputIsJson
  // A JSON title may be the only copy of the actual tool input. Localize
  // only the visible title, keeping the payload and resource routing intact.
  const title = (command && input) || titleData ? undefined : displayToolTitle(locale, tool)
  const summary = <>
    {details && <ChevronRight size={14} />}
    <Icon size={15} aria-label={label} />
    <span dir="auto" title={title}>{previewCommand ? <code>{input}</code> :
      title ? <AgentText inline text={title} /> : label}</span>
    <small className={tool.status === 'failed' ? 'danger' : tool.status === 'running' ? 'gold' : ''}>
      {tool.durationMs != null && duration(intlLocale, tool.durationMs)} {' '}
      {t({ failed: 'common.failed', running: 'main.running', completed: 'common.done', cancelled: 'common.cancelled' }[tool.status])}
      {tool.exitCode != null && tool.exitCode !== 0 && <> · {t('work.exit')} <bdi>{tool.exitCode.toLocaleString(intlLocale, { useGrouping: false })}</bdi></>}
    </small>
  </>
  const resources = <ResponseResources resources={tool.resources} sessionId={sessionId} tool={tool} />
  if (!details) return <><div className="work-tool-line">{summary}</div>{resources}</>
  return <><details className="work-tool" onToggle={e => {
    setExpanded(e.currentTarget.open)
    if (e.currentTarget.open) onExpand?.()
  }}>
    <summary>{summary}</summary>
    {expanded && <div className="work-command">
      {input && <CodePanel label={command ? t('work.command') : t('work.input')} code={input} />}
      {tool.output && (tool.kind === 'subagent_collab' ? <AgentText text={tool.output} sessionId={sessionId} /> :
        <CodePanel label={command ? t('work.output') : t('work.returned')} code={tool.output} />)}
      {tool.structuredOutput && tool.structuredOutput !== tool.output &&
        <CodePanel label={t('work.structured')} language="json" code={tool.structuredOutput} />}
    </div>}
  </details>{resources}</>
})

const ToolGroup = memo(function ToolGroup({ tools, sessionId }: { tools: Tool[]; sessionId?: string }) {
  const { t, intlLocale } = useLanguage()
  // A second matching call may arrive while the first is being inspected.
  // Keep the open row mounted instead of replacing it with a closed group.
  const [keepRows, setKeepRows] = useState(false)
  const expand = useCallback(() => setKeepRows(true), [])
  if (tools.length === 1 || keepRows || tools[0]!.kind === 'subagent_collab') {
    return <div className="work-tool-list">
      {tools.map(t => <ToolRow key={t.id} tool={t} sessionId={sessionId} onExpand={expand} />)}
    </div>
  }
  const { Icon, label } = toolStyle(t, tools[0]!.kind)
  const failed = tools.filter(t => t.status === 'failed').length
  const running = tools.filter(t => t.status === 'running').length
  return <details className="work-tools">
    <summary>
      <ChevronRight size={14} /><Icon size={15} />{label} · {tools.length.toLocaleString(intlLocale)}
      {running > 0 && <span className="gold">{t('main.running')} · {running.toLocaleString(intlLocale)}</span>}
      {failed > 0 && <span className="danger">{t('common.failed')} · {failed.toLocaleString(intlLocale)}</span>}
    </summary>
    {tools.map(t => <ToolRow key={t.id} tool={t} inGroup sessionId={sessionId} />)}
  </details>
})

// Inside employee history, link to the one live form at the end of the chat.
// Other views and sessions without a queued request keep their inline controls.
export const ChatRequests = createContext<readonly EscalationItem[]>([])

function RequestLink({ entry }: { entry: EscalationItem }) {
  const target = 'chat-request-' + entry.id
  return <button type="button" className="small gold-btn" aria-controls={target} onClick={() => {
    const card = document.getElementById(target)
    card?.scrollIntoView({ block: 'center' })
    card?.focus({ preventScroll: true })
  }}>{audienceLabel(entry)} <ArrowDown size={15} /></button>
}

export function WorkPrompt({ prompt, answer, busy, titled, sessionId, source }: {
  prompt: Prompt; answer?: AnswerPrompt; busy?: boolean; titled?: boolean; sessionId?: string; source?: string
}) {
  const { t, intlLocale, locale } = useLanguage()
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const pending = prompt.status === 'pending'
  const approval = prompt.type === 'approval'
  const entry = useContext(ChatRequests).find(q => q.sessionId === sessionId && q.prompt?.type === prompt.type &&
    q.promptId === (approval ? prompt.approvalId : prompt.questionId))
  if (pending && entry) return <RequestLink entry={entry} />
  const multi = !approval && prompt.allowMultiple
  const chosen = !approval && !pending && prompt.options.find(o => o.optionId === prompt.chosenOptionId)
  const response = approval
    ? (prompt.status === 'approved' ? t('chat.approved') : prompt.chosenOption === 'cancel' ? t('common.cancelled') : t('chat.rejected'))
    : prompt.status === 'cancelled' ? t('common.cancelled')
      : prompt.answerText || (chosen && approvalLabel(chosen, locale)) || t('chat.replied')
  const title = approvalTitle(prompt, locale)
  const body = approvalSummary(prompt, locale)
  return <div className={pending ? 'work-prompt' : 'work-prompt resolved'}>
    <div className="work-byline">
      {approval ? <ShieldCheck size={16} /> : <MessageCircleQuestion size={16} />}
      <strong><AgentText inline text={titled ? body : title || (approval ? t('work.approval') : t('common.pending'))} /></strong>
      {source && <small title={source}>{source}</small>}
      {multi && <small>{t('work.multiple')}</small>}
    </div>
    {!titled && body !== title && <AgentText text={body} sessionId={sessionId} />}
    {approval && prompt.command && <CodePanel code={prompt.command} label={t('work.runCommand')} language="shell" />}
    {approval && prompt.filePath && <FileLink path={prompt.filePath} sessionId={sessionId}><code>{prompt.filePath}</code></FileLink>}
    {!pending ? <AgentText text={response} /> : !answer ? <small className="session-attention">{t('common.pending')}</small> :
      approval && prompt.form?.fields.length ? <ApprovalForm prompt={prompt} answer={answer} busy={busy} /> : <>
      <div className="work-options">
        {prompt.options.map(o => {
          const active = selected.includes(o.optionId)
          const label = approvalLabel(o, locale)
          const description = approvalDescription(o, locale)
          const copy = <span className={'recommended' in o && o.recommended ? 'gold' : undefined}><AgentText inline text={label} />
            {description && <small><AgentText inline text={description} /></small>}
          </span>
          return multi ? <label key={o.optionId}>
            <input type="checkbox" checked={active} disabled={busy} onChange={() => setSelected(active
              ? selected.filter(id => id !== o.optionId) : [...selected, o.optionId])} />{copy}
          </label> : <button key={o.optionId} type="button" className="small" data-kind={'kind' in o ? o.kind : undefined}
            aria-label={!label && 'kind' in o ? approvalActionName(o.kind, t) : undefined}
            disabled={busy} onClick={() => answer(prompt, o.optionId)}>
            {'kind' in o && <ApprovalIcon kind={o.kind} />}{copy}
          </button>
        })}
      </div>
      {multi && <button className="small primary" disabled={busy || !selected.length}
        onClick={() => answer(prompt, undefined, undefined, selected)}><Check size={15} />{t('work.submitSelected')} {selected.length ? selected.length.toLocaleString(intlLocale) : ''}</button>}
      {!approval && prompt.allowFreeText && <form className="composer"
        onSubmit={e => { e.preventDefault(); if (!busy && text.trim()) answer(prompt, undefined, text.trim()) }}>
        <input dir="auto" aria-label={t('work.custom')} value={text} onChange={e => setText(e.target.value)} placeholder={t('work.enter')} />
        <button type="submit" disabled={busy || !text.trim()} className="primary" aria-label={t('work.submitAnswer')}><Check size={16} /></button>
      </form>}
    </>}
  </div>
}

function ImageResult({ block, sessionId }: { block: Extract<LocalMessageBlock, { type: 'generated_image' }>; sessionId?: string }) {
  const { t, locale } = useLanguage()
  const { path, status, description } = block
  const error = status === 'failed' ? workNoticeText(locale, block.errorNotice) ?? block.error : undefined
  const label = t(block.purpose === 'view' ? 'work.viewImage' : 'work.image')
  const state = t({ running: 'main.running', completed: 'common.done', failed: 'common.failed' }[status])
  return <div>
    <div className="work-byline"><ImageIcon size={16} />{label} · {state}
      {path && <small title={path}><FileLink path={path} sessionId={sessionId}>{path.split('/').pop()}</FileLink></small>}
    </div>
    {description && <AgentText text={description} sessionId={sessionId} />}
    {error && <small className="danger">{error}</small>}
    {status === 'completed' && (path
      ? <MediaPreview key={path} sessionId={sessionId} path={path} label={description} mimeType="image/*" />
      : <small>{t('people.preview')} · {t('common.unavailable')}</small>)}
  </div>
}

function FileChange({ change, sessionId }: { change: Extract<LocalMessageBlock, { type: 'file_change' }>; sessionId?: string }) {
  const { t, intlLocale } = useLanguage()
  const [open, setOpen] = useState(false)
  const summary = <>
    <FileDiff size={15} />{{ modified: t('git.modified'), added: t('git.added'), deleted: t('git.deleted') }[change.kind]}
    {change.kind === 'deleted' ? <code>{change.path}</code> :
      <FileLink path={change.path} sessionId={sessionId}><code>{change.path}</code></FileLink>}
    {change.additions != null && <span className="mint">+{change.additions.toLocaleString(intlLocale)}</span>}
    {change.deletions != null && <span className="danger">−{change.deletions.toLocaleString(intlLocale)}</span>}
  </>
  return change.diff ? <details className="work-change" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} />{summary}</summary>
    {open && <CodePanel code={change.diff} language="diff" />}
  </details> : <div className="work-byline">{summary}</div>
}

export function visibleBlock(b: LocalMessageBlock) {
  return b.type === 'thinking' ? b.summary && b.text.trim() : b.type !== 'text' || b.text.trim() || b.resources?.length
}

export const WorkBlocks = memo(function WorkBlocks({ blocks, busy, answer, sessionId, compactImages }: {
  blocks: LocalMessageBlock[]
  busy?: boolean
  answer?: AnswerPrompt
  sessionId?: string
  compactImages?: boolean
}) {
  const { t, locale } = useLanguage()
  const panel = useWorkspacePanel()
  const rows = useMemo(() => {
    const grouped: (Exclude<LocalMessageBlock, Tool> | Tool[])[] = []
    for (const block of blocks) {
      if (!visibleBlock(block)) continue
      const prev = grouped.at(-1)
      if (block.type !== 'tool_call') grouped.push(block)
      else if (Array.isArray(prev) && prev[0]!.kind === block.kind && prev[0]!.name === block.name &&
          !block.resources?.length && !prev[0]!.resources?.length) prev.push(block)
      else grouped.push([block])
    }
    return grouped
  }, [blocks])
  return <div className="work-blocks">
    {rows.map(block => {
      if (Array.isArray(block)) return <ToolGroup key={block[0]!.id} tools={block} sessionId={sessionId} />
      switch (block.type) {
        case 'thinking':
        case 'text': {
          const notice = block.type === 'text' ? workNoticeText(locale, block.errorNotice) : undefined
          const label = block.type === 'thinking' ? (block.done ? t('work.thoughts') : t('work.thoughts') + ' · ' + t('campus.thinking'))
            : block.review ? t('work.review') + ' · ' + t('work.returned') : block.plan ? t('work.plan') : block.commentary ? t('work.commentary') : ''
          return <div className={label ? 'work-narration annotated' : 'work-narration'} key={block.id}>
            {label && <small>{label}</small>}
            <AgentText text={notice ?? block.text} sessionId={sessionId} />
            {block.type === 'text' && <ResponseResources resources={block.resources} sessionId={sessionId} />}
          </div>
        }
        case 'approval':
        case 'ask_question':
          return <WorkPrompt key={block.id} prompt={block} busy={busy} answer={answer} sessionId={sessionId} />
        case 'file_change':
          return <FileChange key={block.id} change={block} sessionId={sessionId} />
        case 'media':
          return panel ? <div key={block.id}>
            <FileLink path={block.path} sessionId={sessionId}>{block.path.split('/').pop()}</FileLink>
            <MediaPreview sessionId={sessionId} path={block.path} mimeType={block.mimeType} />
          </div> : <MediaPreview key={block.id} sessionId={sessionId} path={block.path} mimeType={block.mimeType} />
        case 'generated_image':
          if (compactImages && block.status === 'completed' && block.path) {
            return <MediaPreview key={block.id} sessionId={sessionId} path={block.path}
              mimeType="image/*" label={block.description || t('app.meeting') + ' · ' + t('chat.image')} />
          }
          return <ImageResult key={block.id} block={block} sessionId={sessionId} />
      }
    })}
  </div>
})

const itemStates: Record<EmployeeWorkItem['status'], string> = {
  planned: 'work.pending', in_progress: 'work.active', waiting: 'common.waiting', needs_you: 'work.action', done: 'common.delivered', cancelled: 'common.cancelled'
}

export const itemTime = createTimeFormatter({ month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export function ItemState({ item }: { item: EmployeeWorkItem }) {
  const { t } = useLanguage()
  return item.archivedAt
    ? <span className="work-state is-archived" title={t('people.archived') + ' · ' + itemTime(item.archivedAt)}><Archive size={14} />{t('people.archived')}</span>
    : item.acceptedAt ? <span className="work-state is-done">{t('common.done')}</span>
    : <span className={`work-state is-${item.status}`}>{t(itemStates[item.status])}</span>
}

export const clockTime = createTimeFormatter({ hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false })

function AutomaticMessage({ message }: { message: LocalMessage }) {
  const { t } = useLanguage()
  const source = message.text || message.blocks.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n')
  return <div className="work-automatic">
    <div className="work-byline"><GitFork size={15} /><strong>{t('work.automatic')}</strong>
      <time>{clockTime(message.createdAt)}</time>
    </div>
    <details><summary><ChevronRight size={14} />{t('work.original')}</summary>
      <CodePanel code={source} label={t('work.sent')} />
    </details>
  </div>
}

export function hasWorkContent(message: LocalMessage) {
  return message.role !== 'assistant' || Boolean(message.text || message.planSteps?.length || message.planExplanation ||
    message.attachments?.length || message.turnDiff || message.corrections?.length || message.subagents?.length ||
    message.blocks.some(visibleBlock))
}

export function SessionProgress({ session }: { session: LocalSession }) {
  const { t, intlLocale } = useLanguage()
  const { goal, backgroundTaskCount } = session
  if (!goal && !backgroundTaskCount) return null
  return <div className="work-progress">
    {goal && <details>
      <summary><ChevronRight size={14} /><ListChecks size={15} />
        {t('people.goal')} · {t({ active: 'work.active', paused: 'campus.paused', blocked: 'work.blocked', usageLimited: 'work.limited', budgetLimited: 'work.budget', complete: 'common.done' }[goal.status])}
        <span>{goal.objective}</span>
      </summary>
      <AgentText text={goal.objective} />
      {(goal.tokensUsed != null || goal.timeUsedSeconds != null) && <small>
        {goal.tokensUsed != null && <>{t('chat.tokens')} · {t('providers.used')} <bdi dir="ltr">
          {goal.tokensUsed.toLocaleString(intlLocale)}
          {goal.tokenBudget != null && ' / ' + goal.tokenBudget.toLocaleString(intlLocale)}
        </bdi></>}
        {goal.tokensUsed != null && goal.timeUsedSeconds != null && ' · '}
        {goal.timeUsedSeconds != null && <>{t('work.elapsed')} · {Math.round(goal.timeUsedSeconds).toLocaleString(intlLocale,
          { style: 'unit', unit: 'second', unitDisplay: 'long' })}</>}
      </small>}
    </details>}
    {!!backgroundTaskCount && <div role="status"><Timer size={14} />{t('people.background')} · {backgroundTaskCount.toLocaleString(intlLocale)}</div>}
  </div>
}

export function TurnDiff({ diff }: { diff?: string }) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  if (!diff) return null
  return <details className="work-change" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} /><FileDiff size={15} />{t('work.diff')}</summary>
    {open && <CodePanel code={diff} language="diff" />}
  </details>
}

const childStatus = new Map<string, [label: string, tone: string]>([
  ['completed', ['common.done', 'session-done']], ['succeeded', ['common.done', 'session-done']], ['done', ['common.done', 'session-done']],
  ['running', ['main.running', 'session-running']], ['inprogress', ['main.running', 'session-running']],
  ['pending', ['work.pending', 'session-muted']], ['queued', ['common.queued', 'session-muted']],
  ['failed', ['common.failed', 'session-error']], ['error', ['common.failed', 'session-error']], ['errored', ['common.failed', 'session-error']],
  ['cancelled', ['common.cancelled', 'session-muted']], ['interrupted', ['common.interrupted', 'session-error']],
  ['waiting_parent', ['common.reply', 'session-attention']], ['asking', ['common.reply', 'session-attention']],
  ['requires_action', ['common.pending', 'session-attention']], ['waiting_approval', ['common.pending', 'session-attention']],
  ['in_progress', ['main.running', 'session-running']], ['idle', ['common.idle', 'session-muted']],
  ['waiting', ['common.waiting', 'session-attention']], ['canceled', ['common.cancelled', 'session-muted']],
  ['stopped', ['campus.ended', 'session-done']], ['shutdown', ['campus.ended', 'session-done']]
])

interface TaskProps {
  agent: NativeSubagent
  sessionId: string
  messageId: string
  chatId?: string
  answer?: AnswerPrompt
  busy: boolean
}

function TaskNotice({ loading, failed, running, retry }: {
  loading?: boolean; failed?: boolean; running?: boolean; retry?: () => void
}) {
  const { t } = useLanguage()
  return <div className="work-child-notice" role="status">
    {failed ? t('work.workerChat') + ' · ' + t('people.readFailed')
      : loading ? t('work.workerChat') + ' · ' + t('common.loading')
      : running ? t('work.latest') + ' · ' + t('common.waiting') : t('people.record') + ' · ' + t('people.empty')}
    {failed && <button className="small" type="button" onClick={retry}><RotateCw size={15} />{t('common.retry')}</button>}
  </div>
}

// Only companion fields carry app provenance. Older or unrecognized notices
// leave the original task status, external diagnostic or model text intact.
export function workNoticeText(locale: Locale, notice?: string) {
  const source = captureMainMessage(notice)
  return source ? displayMainMessage(locale, source) : undefined
}

export function traceErrorText(locale: Locale, trace?: RobotTraceResult | null) {
  if (!trace) return
  return workNoticeText(locale, trace.errorNotice) ?? trace.error
}

function WorkerConversation({ agent, sessionId, messageId, chatId, busy, answer, panel, childId }: TaskProps & {
  chatId: string
  childId: string
  panel: RefObject<HTMLDivElement | null>
}) {
  const { spaceKey, robotTrace } = useIIParkStore()
  const [session, setSession] = useState<LocalSession | null>()
  const liveError = useWorkError(session, childId)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const watcher = watchSession(childId, setSession, () => setSession(null),
      { spaceKey, robotTrace, chatId, parentId: sessionId, messageId, agentId: agent.id })
    return watcher.close
  }, [spaceKey, robotTrace, chatId, sessionId, messageId, agent.id, childId, attempt])

  // Follow new output only when already reading the end of the conversation.
  const previousHeight = useRef<number>(undefined)
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || !session) return
    if (previousHeight.current != null && previousHeight.current - el.scrollTop - el.clientHeight < 24) {
      el.scrollTop = el.scrollHeight
    }
    previousHeight.current = el.scrollHeight
  }, [session, panel])

  const messages = useMemo(() => session ? session.messages.filter(hasWorkContent) : [], [session?.messages])
  const currentSessionId = session?.id
  const answerHere = useMemo<AnswerPrompt | undefined>(() => {
    if (!answer || !currentSessionId) return undefined
    return (prompt, option, text, options, form, target) =>
      answer(prompt, option, text, options, form, target ?? currentSessionId)
  }, [answer, currentSessionId])

  if (!session) return <TaskNotice loading={session === undefined} failed={session === null}
    retry={() => { setSession(undefined); retry(n => n + 1) }} />
  const report = session.subagentReportDone?.summary
  const error = liveError ?? (session.status === 'error' ? agent.error : undefined)
  return <>
    <SessionProgress session={session} />
    <VirtualList
      items={messages}
      scrollRef={panel}
      estimateHeight={120}
      pinLast
      getKey={m => m.id}
      renderItem={m => <WorkMessage message={m} sessionId={session.id} chatId={chatId}
        answer={answerHere} busy={busy} />}
    />
    {report && (!error || (report !== session.lastError && report !== agent.error)) && !messages.some(m => m.role === 'assistant' &&
      (m.text === report || m.blocks.some(b => b.type === 'text' && b.text === report))) &&
      <AgentText text={report} sessionId={session.id} />}
    {error && <div className="work-warning">{error}</div>}
    {!error && !report && !messages.some(m => m.role === 'assistant') &&
      <TaskNotice running={session.status === 'running' || agent.status === 'running'} />}
  </>
}

// Native adapters can attach blocks directly to a turn. Those blocks keep
// their live controls even if we need the trace for an error notice.
function InlineWork({ agent, chatId, sessionId, messageId, answer, busy }: TaskProps) {
  const { locale } = useLanguage()
  const store = useIIParkStore()
  const [trace, setTrace] = useState<RobotTraceResult | null>()
  const [attempt, retry] = useState(0)
  const native = !!chatId && agent.source !== 'iipark' && !agent.childSessionId
  const hydrate = native && !agent.blocks?.length
  const readTrace = hydrate || (native && !!agent.error)
  useEffect(() => {
    if (!readTrace || !chatId) return
    let closed = false
    const robotId = 's:' + agent.id
    setTrace(undefined)
    void store.robotTrace(chatId, robotId).then(result => {
      if (!closed) setTrace(matchesTrace(result, { parentId: sessionId, messageId, agentId: agent.id })
        ? result : null)
    }, () => { if (!closed) setTrace(null) })
    return () => { closed = true }
  }, [store, readTrace, chatId, sessionId, messageId, agent.id, agent.status, agent.error, attempt])
  const blocks = (hydrate ? trace?.blocks : agent.blocks) ?? []
  // A refreshed mirror may already have a different diagnostic from the
  // in-flight trace. Only its matching companion can label that diagnostic.
  const error = readTrace && trace && (!agent.error || trace.error === agent.error)
    ? traceErrorText(locale, trace) : agent.error
  const hasContent = agent.message || error || agent.turnDiff || agent.planSteps?.length || agent.planExplanation ||
    blocks.some(visibleBlock)
  return <>
    <WorkPlan steps={agent.planSteps} explanation={agent.planExplanation} />
    <WorkBlocks blocks={blocks} sessionId={sessionId} busy={busy} answer={hydrate ? undefined : answer} />
    {agent.message && !blocks.some(b => b.type === 'text' && b.text.trim() && !b.commentary && !b.plan) &&
      <AgentText text={agent.message} sessionId={sessionId} />}
    {!blocks.some(b => b.type === 'file_change' && b.diff) && <TurnDiff diff={agent.turnDiff} />}
    {error && <div className="danger">{error}</div>}
    {(!hasContent || (hydrate && trace === null)) && <TaskNotice running={agent.status === 'running'}
      loading={hydrate && trace === undefined} failed={hydrate && trace === null} retry={() => retry(n => n + 1)} />}
  </>
}

function Subagent(props: TaskProps) {
  const { t } = useLanguage()
  const { agent, sessionId, chatId } = props
  const [open, setOpen] = useState(false)
  const id = useId()
  const row = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const assignment = agent.title || agent.role || agent.description || t('main.subagent')
  const title = agent.sessionTitle && agent.sessionTitle !== assignment
    ? assignment + ' · ' + agent.sessionTitle : assignment
  const pending = !!(agent.pendingApprovalCount || agent.pendingQuestionCount) || agent.blocks?.some(b =>
    (b.type === 'approval' || b.type === 'ask_question') && b.status === 'pending')
  const child = childStatus.get(agent.status?.toLowerCase() ?? '')
  const status = pending ? t('common.pending') : (child ? t(child[0]) : agent.status)
  const managed = agent.source === 'iipark'
  const request = useContext(ChatRequests).find(q => q.sessionId === agent.childSessionId)

  // Reveal only the portion clipped by the feed, including after the async read.
  // Preserve the opening position across async growth and multiple open tasks.
  useLayoutEffect(() => {
    const button = row.current
    const body = panel.current
    const feed = button?.closest<HTMLElement>('.work-child-body, .work-content, .chat-feed')
    if (!open || !button || !feed || !body) return
    const before = feed.scrollTop
    let expected = before
    const observer = new ResizeObserver(() => {
      const available = Math.max(96, feed.clientHeight - button.offsetHeight - 16)
      body.style.setProperty('--task-height', available + 'px')
      if (Math.abs(feed.scrollTop - expected) > 1) return
      const top = feed.getBoundingClientRect().top
      const clipped = body.getBoundingClientRect().bottom - top - feed.clientHeight + 6
      const room = button.getBoundingClientRect().top - top - 6
      if (clipped > 0 && room > 0) feed.scrollTop += Math.min(clipped, room)
      expected = feed.scrollTop
    })
    observer.observe(button)
    observer.observe(feed)
    observer.observe(body)
    return () => {
      observer.disconnect()
      if (button.getAttribute('aria-expanded') === 'false') feed.scrollTop = before
    }
  }, [open])

  return <div className="work-child" onKeyDown={e => {
    if (!open || e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return
    e.preventDefault()
    e.stopPropagation()
    setOpen(false)
    row.current?.focus({ preventScroll: true })
  }}>
    <button type="button" className="work-child-toggle" ref={row} id={id} aria-expanded={open} aria-controls={id + '-body'}
      title={[t(open ? 'work.collapse' : 'work.expand'), t('work.workerChat'), title].join(' · ')} onClick={() => setOpen(v => !v)}>
      <ChevronRight size={15} aria-hidden="true" />
      <span className="work-child-avatar" aria-hidden="true">
        <RobotPortrait id={'s:' + agent.id} source={managed ? 'subagent' : 'native'} fallback={<GitFork size={15} />} />
      </span>
      <span className="work-child-title" dir="auto">{title}</span>
      {!request && <small className={pending ? 'session-attention' : agent.error ? 'session-error' :
        child?.[1] ?? 'session-muted'}>{status}</small>}
    </button>
    {request && <RequestLink entry={request} />}
    <div ref={panel} id={id + '-body'} role="region" aria-labelledby={id} hidden={!open} tabIndex={0}
      className="work-child-body">
      {open && (managed && chatId && agent.childSessionId
        ? <WorkerConversation {...props} chatId={chatId} childId={agent.childSessionId} panel={panel} />
        : <InlineWork {...props} sessionId={managed && agent.childSessionId || sessionId}
          answer={managed ? undefined : props.answer} />)}
    </div>
  </div>
}

// Chat replies and work notices have separate receipts, even when they share a chat.
export function ReplySeen({ sessionId, messageId, onRead, onError }: {
  sessionId: string; messageId: string; onRead?: () => void; onError: (error: unknown) => void
}) {
  const marker = useRef<HTMLSpanElement>(null)
  const callbacks = useRef({ onRead, onError })
  callbacks.current = { onRead, onError }
  useEffect(() => {
    const node = marker.current
    if (!node) return
    let visible = false
    let sent = false
    let disposed = false
    const mark = () => {
      if (disposed || sent || !visible || !node.isConnected || document.hidden || !document.hasFocus() || node.closest('[inert]')) return
      sent = true
      observer.disconnect()
      void window.iipark.sessions.readBossReply(sessionId, messageId)
        .then(() => callbacks.current.onRead?.())
        .catch(e => {
          if (!disposed) callbacks.current.onError(e ?? actionError(tr => tr('chat.read') + ' · ' + tr('common.failed')))
        })
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting
      mark()
    })
    observer.observe(node)
    window.addEventListener('focus', mark)
    document.addEventListener('focusin', mark)
    document.addEventListener('visibilitychange', mark)
    return () => {
      disposed = true
      observer.disconnect()
      window.removeEventListener('focus', mark)
      document.removeEventListener('focusin', mark)
      document.removeEventListener('visibilitychange', mark)
    }
  }, [sessionId, messageId])
  return <span ref={marker} aria-hidden="true" style={{ display: 'block' }} />
}

export const WorkMessage = memo(function WorkMessage({ message, answer, busy, sessionId, employeeName, chatId }: {
  employeeName?: string
  chatId?: string
  message: LocalMessage; answer?: AnswerPrompt; busy: boolean; sessionId: string
}) {
  const { t } = useLanguage()
  if (message.role === 'user' && message.automated) return <AutomaticMessage message={message} />
  const owner = message.role === 'user'
  return <div className="work-message" data-role={message.role}>
    <div className="work-byline">
      <strong>{owner ? t('work.you') : message.role === 'assistant' ? employeeName || t('work.agent') : t('work.system')}</strong>
      <time>{clockTime(message.createdAt)}</time>
    </div>
    <ChatReferences selection={message} />
    <ChatImages attachments={message.attachments?.filter(file => file.kind === 'image')} />
    {message.attachments?.filter(file => file.kind === 'file').map(file =>
      <div key={file.id}><FileLink path={file.path} sessionId={sessionId}>{file.name}</FileLink></div>)}
    <WorkPlan steps={message.planSteps} explanation={message.planExplanation} />
    {owner && message.text ? <AgentText text={message.text} /> : message.blocks.length
      ? <WorkBlocks blocks={message.blocks} answer={answer} busy={busy} sessionId={sessionId} />
      : message.text && <AgentText text={message.text} sessionId={sessionId} />}
    {message.subagents?.map(agent => <Subagent key={JSON.stringify([sessionId, message.id, agent.id, agent.source, agent.childSessionId])}
      agent={agent} sessionId={sessionId} messageId={message.id} chatId={chatId} busy={busy} answer={answer} />)}
    {!message.blocks.some(b => b.type === 'file_change' && b.diff) && <TurnDiff diff={message.turnDiff} />}
    {message.corrections?.map(c => <WorkMessage key={c.id} message={c} busy={busy} sessionId={sessionId} />)}
  </div>
})
