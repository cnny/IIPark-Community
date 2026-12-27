import { RobotPortrait } from './editionPeople.js'
import {
  Archive, ArrowDown, Check, ChevronRight, Circle, CircleDot, FileDiff, FileSearch, GitFork, Globe, ImageIcon, RotateCw,
  AudioLines, Brain, ListChecks, MessageCircleQuestion, Plug, ShieldCheck, Terminal, Timer, Video, Wrench
} from 'lucide-react'
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { EmployeeWorkItem } from '../../shared/employees.js'
import type { EscalationItem } from '../../shared/company.js'
import type { ApprovalFormValues, LocalMessage, LocalMessageBlock, LocalSession, NativeSubagent, PlanStep } from '../../shared/types.js'
import { matchesTrace, watchSession } from '../state/employeeSession.js'
import { useIIParkStore } from '../state/store.js'
import { audienceLabel } from '../state/taskDetail.js'
import { createTimeFormatter } from '../state/logic.js'
import { ApprovalForm, ApprovalIcon } from './ApprovalForm.js'
import { MediaPreview } from './ResponsePreview.js'
import { ResponseResources } from './ResponseResources.js'
import { AgentText, CodePanel, FileLink, jsonData } from './AgentText.js'
import { ChatImages, ChatReferences } from './ChatComposer.js'
import { useWorkspacePanel } from './workspaceContext.js'

type Tool = Extract<LocalMessageBlock, { type: 'tool_call' }>
type Prompt = Extract<LocalMessageBlock, { type: 'approval' | 'ask_question' }>
export type AnswerPrompt = (prompt: Prompt, optionId?: string, text?: string, optionIds?: string[], formValues?: ApprovalFormValues, childId?: string) => void

export function WorkPlan({ steps, explanation }: { steps?: PlanStep[]; explanation?: string }) {
  if (!steps?.length && !explanation) return null
  return <div className="work-plan">
    <div className="work-byline"><ListChecks size={16} /><strong>执行计划</strong>
      {!!steps?.length && <small>{steps.filter(s => s.status === 'completed').length} / {steps.length} 已完成</small>}
    </div>
    {explanation && <AgentText text={explanation} />}
    {steps?.map(step => <div className="work-step" key={step.id}>
      {step.status === 'completed' ? <Check className="mint" size={15} aria-label="已完成" /> :
        step.status === 'in_progress' ? <CircleDot className="gold" size={15} aria-label="执行中" /> : <Circle size={13} aria-label="待执行" />}
      <AgentText text={step.content} />
      {step.priority && <small>{{ high: '高', medium: '中', low: '低' }[step.priority]}优先级</small>}
    </div>)}
  </div>
}

// Presentation follows native tool kinds. User-facing titles and command text are never used to infer the operation.
function toolStyle(kind?: string) {
  switch (kind) {
    case 'commandExecution': case 'execute': return { Icon: Terminal, label: '执行命令' }
    case 'subagent_collab': return { Icon: GitFork, label: '子代理协作' }
    case 'fileChange': case 'edit': case 'delete': case 'move': return { Icon: FileDiff, label: '文件操作' }
    case 'read': case 'search': return { Icon: FileSearch, label: '查阅资料' }
    case 'webSearch': case 'fetch': return { Icon: Globe, label: '网络检索' }
    case 'mcpToolCall': case 'mcp': return { Icon: Plug, label: 'MCP 工具' }
    case 'image_generation': return { Icon: ImageIcon, label: '生成图片' }
    case 'audio_generation': return { Icon: AudioLines, label: '生成音频' }
    case 'video_generation': return { Icon: Video, label: '生成视频' }
    case 'review': return { Icon: ListChecks, label: '审查' }
    case 'think': return { Icon: Brain, label: '思考' }
    case 'switch_mode': return { Icon: ListChecks, label: '切换模式' }
    case 'dynamicToolCall': case 'functionCallOutput': case 'hookPrompt': return { Icon: Plug, label: '扩展工具' }
    default: return { Icon: Wrench, label: '工具调用' }
  }
}

function ToolRow({ tool, inGroup, sessionId }: { tool: Tool; inGroup?: boolean; sessionId?: string }) {
  const [expanded, setExpanded] = useState(false)
  const { Icon, label } = toolStyle(tool.kind)
  const titleData = jsonData(tool.title)
  const input = tool.input || (titleData ? tool.title : undefined)
  const details = !!(input || tool.output || tool.structuredOutput)
  const command = tool.kind === 'commandExecution' || tool.kind === 'execute'
  const previewCommand = command && inGroup && input && !jsonData(input)
  const summary = <>
    {details && <ChevronRight size={14} />}
    <Icon size={15} aria-label={label} />
    <span>{previewCommand ? <code>{input}</code> :
      (command && input) || titleData ? label : <AgentText inline text={tool.title || label} />}</span>
    <small className={tool.status === 'failed' ? 'danger' : tool.status === 'running' ? 'gold' : ''}>
      {tool.durationMs != null && (tool.durationMs < 1000 ? tool.durationMs + ' ms' : (tool.durationMs / 1000).toFixed(1) + ' s')} {' '}
      {{ failed: '失败', running: '运行中', completed: '完成', cancelled: '已取消' }[tool.status]}
      {tool.exitCode != null && tool.exitCode !== 0 && ` · 退出码 ${tool.exitCode}`}
    </small>
  </>
  const resources = <ResponseResources resources={tool.resources} sessionId={sessionId} tool={tool} />
  if (!details) return <><div className="work-tool-line">{summary}</div>{resources}</>
  return <><details className="work-tool" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>{summary}</summary>
    {expanded && <div className="work-command">
      {input && <CodePanel label={command ? '命令' : '输入参数'} code={input} />}
      {tool.output && (tool.kind === 'subagent_collab' ? <AgentText text={tool.output} sessionId={sessionId} /> :
        <CodePanel label={command ? '命令输出' : '返回结果'} code={tool.output} />)}
      {tool.structuredOutput && tool.structuredOutput !== tool.output &&
        <CodePanel label="结构化结果" language="json" code={tool.structuredOutput} />}
    </div>}
  </details>{resources}</>
}

function ToolGroup({ tools, sessionId }: { tools: Tool[]; sessionId?: string }) {
  if (tools.length === 1 || tools[0]!.kind === 'subagent_collab') {
    return <div className="work-tool-list">{tools.map(t => <ToolRow key={t.id} tool={t} sessionId={sessionId} />)}</div>
  }
  const { Icon, label } = toolStyle(tools[0]!.kind)
  const failed = tools.filter(t => t.status === 'failed').length
  const running = tools.filter(t => t.status === 'running').length
  return <details className="work-tools">
    <summary>
      <ChevronRight size={14} /><Icon size={15} />{label} · {tools.length} 次
      {running > 0 && <span className="gold">{running} 项运行中</span>}
      {failed > 0 && <span className="danger">{failed} 项失败</span>}
    </summary>
    {tools.map(t => <ToolRow key={t.id} tool={t} inGroup sessionId={sessionId} />)}
  </details>
}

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
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const pending = prompt.status === 'pending'
  const approval = prompt.type === 'approval'
  const entry = useContext(ChatRequests).find(q => q.sessionId === sessionId && q.prompt?.type === prompt.type &&
    q.promptId === (approval ? prompt.approvalId : prompt.questionId))
  if (pending && entry) return <RequestLink entry={entry} />
  const multi = !approval && prompt.allowMultiple
  const response = approval
    ? (prompt.status === 'approved' ? '已批准' : prompt.chosenOption === 'cancel' ? '已取消' : '已拒绝')
    : prompt.status === 'cancelled' ? '已取消'
      : prompt.answerText || prompt.options.find(o => o.optionId === prompt.chosenOptionId)?.label || '已回答'
  const body = approval ? prompt.summary : prompt.question
  return <div className={pending ? 'work-prompt' : 'work-prompt resolved'}>
    <div className="work-byline">
      {approval ? <ShieldCheck size={16} /> : <MessageCircleQuestion size={16} />}
      <strong><AgentText inline text={titled ? body : prompt.title || (approval ? '操作审批' : '需要确认')} /></strong>
      {source && <small title={source}>{source}</small>}
      {multi && <small>可多选</small>}
    </div>
    {!titled && body !== prompt.title && <AgentText text={body} sessionId={sessionId} />}
    {approval && prompt.command && <CodePanel code={prompt.command} label="请求执行" language="shell" />}
    {approval && prompt.filePath && <FileLink path={prompt.filePath} sessionId={sessionId}><code>{prompt.filePath}</code></FileLink>}
    {!pending ? <AgentText text={response} /> : !answer ? <small className="session-attention">待确认</small> :
      approval && prompt.form?.fields.length ? <ApprovalForm prompt={prompt} answer={answer} busy={busy} /> : <>
      <div className="work-options">
        {prompt.options.map(o => {
          const active = selected.includes(o.optionId)
          const copy = <span className={'recommended' in o && o.recommended ? 'gold' : undefined}><AgentText inline text={o.label} />
            {'description' in o && o.description && <small><AgentText inline text={o.description} /></small>}
          </span>
          return multi ? <label key={o.optionId}>
            <input type="checkbox" checked={active} disabled={busy} onChange={() => setSelected(active
              ? selected.filter(id => id !== o.optionId) : [...selected, o.optionId])} />{copy}
          </label> : <button key={o.optionId} type="button" className="small" data-kind={'kind' in o ? o.kind : undefined}
            disabled={busy} onClick={() => answer(prompt, o.optionId)}>
            {'kind' in o && <ApprovalIcon kind={o.kind} />}{copy}
          </button>
        })}
      </div>
      {multi && <button className="small primary" disabled={busy || !selected.length}
        onClick={() => answer(prompt, undefined, undefined, selected)}><Check size={15} />提交所选 {selected.length || ''}</button>}
      {!approval && prompt.allowFreeText && <form className="composer"
        onSubmit={e => { e.preventDefault(); if (!busy && text.trim()) answer(prompt, undefined, text.trim()) }}>
        <input aria-label="自定义回答" value={text} onChange={e => setText(e.target.value)} placeholder="输入回答…" />
        <button type="submit" disabled={busy || !text.trim()} className="primary" aria-label="提交回答"><Check size={16} /></button>
      </form>}
    </>}
  </div>
}

function ImageResult({ block, sessionId }: { block: Extract<LocalMessageBlock, { type: 'generated_image' }>; sessionId?: string }) {
  const { path, status, description, error } = block
  const label = block.purpose === 'view'
    ? { running: '正在查看图片', completed: '已查看图片', failed: '查看图片失败' }
    : { running: '图片生成中', completed: '已生成图片', failed: '图片生成失败' }
  return <div>
    <div className="work-byline"><ImageIcon size={16} />{label[status]}
      {path && <small title={path}><FileLink path={path} sessionId={sessionId}>{path.split('/').pop()}</FileLink></small>}
    </div>
    {description && <AgentText text={description} sessionId={sessionId} />}
    {status === 'failed' && error && <small className="danger">{error}</small>}
    {status === 'completed' && (path
      ? <MediaPreview key={path} sessionId={sessionId} path={path} label={description} mimeType="image/*" />
      : <small>暂无可用预览</small>)}
  </div>
}

function FileChange({ change, sessionId }: { change: Extract<LocalMessageBlock, { type: 'file_change' }>; sessionId?: string }) {
  const [open, setOpen] = useState(false)
  const summary = <>
    <FileDiff size={15} />{{ modified: '修改', added: '新增', deleted: '删除' }[change.kind]}
    {change.kind === 'deleted' ? <code>{change.path}</code> :
      <FileLink path={change.path} sessionId={sessionId}><code>{change.path}</code></FileLink>}
    {change.additions != null && <span className="mint">+{change.additions}</span>}
    {change.deletions != null && <span className="danger">−{change.deletions}</span>}
  </>
  return change.diff ? <details className="work-change" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} />{summary}</summary>
    {open && <CodePanel code={change.diff} language="diff" />}
  </details> : <div className="work-byline">{summary}</div>
}

function visibleBlock(b: LocalMessageBlock) {
  return b.type === 'thinking' ? b.summary && b.text.trim() : b.type !== 'text' || b.text.trim() || b.resources?.length
}

export function WorkBlocks({ blocks, busy, answer, sessionId, compactImages }: {
  blocks: LocalMessageBlock[]
  busy?: boolean
  answer?: AnswerPrompt
  sessionId?: string
  compactImages?: boolean
}) {
  const panel = useWorkspacePanel()
  const rows: (Exclude<LocalMessageBlock, Tool> | Tool[])[] = []
  for (const block of blocks) {
    if (!visibleBlock(block)) continue
    const prev = rows.at(-1)
    if (block.type !== 'tool_call') rows.push(block)
    else if (Array.isArray(prev) && prev[0]!.kind === block.kind && prev[0]!.name === block.name &&
        !block.resources?.length && !prev[0]!.resources?.length) prev.push(block)
    else rows.push([block])
  }
  return <div className="work-blocks">
    {rows.map(block => {
      if (Array.isArray(block)) return <ToolGroup key={block[0]!.id} tools={block} sessionId={sessionId} />
      switch (block.type) {
        case 'thinking':
        case 'text': {
          const label = block.type === 'thinking' ? (block.done ? '思考摘要' : '思考摘要 · 生成中')
            : block.review ? '审查结论' : block.plan ? '执行方案' : block.commentary ? '进展说明' : ''
          return <div className={label ? 'work-narration annotated' : 'work-narration'} key={block.id}>
            {label && <small>{label}</small>}
            <AgentText text={block.text} sessionId={sessionId} />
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
              mimeType="image/*" label={block.description || '会议图片'} />
          }
          return <ImageResult key={block.id} block={block} sessionId={sessionId} />
      }
    })}
  </div>
}

const itemStates: Record<EmployeeWorkItem['status'], string> = {
  in_progress: '进行中', waiting: '等待中', needs_you: '待处理', done: '已交付', cancelled: '已取消'
}

export const itemTime = createTimeFormatter({ month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export function ItemState({ item }: { item: EmployeeWorkItem }) {
  return item.archivedAt
    ? <span className="work-state is-archived" title={'归档于 ' + itemTime(item.archivedAt)}><Archive size={14} />已归档</span>
    : item.acceptedAt ? <span className="work-state is-done">已完成</span>
    : <span className={`work-state is-${item.status}`}>{itemStates[item.status]}</span>
}

export const clockTime = createTimeFormatter({ hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false })

function AutomaticMessage({ message }: { message: LocalMessage }) {
  const source = message.text || message.blocks.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n')
  return <div className="work-automatic">
    <div className="work-byline"><GitFork size={15} /><strong>自动指令</strong>
      <time>{clockTime(message.createdAt)}</time>
    </div>
    <details><summary><ChevronRight size={14} />查看原始指令</summary>
      <CodePanel code={source} label="发送给代理的内容" />
    </details>
  </div>
}

export function hasWorkContent(message: LocalMessage) {
  return message.role !== 'assistant' || Boolean(message.text || message.planSteps?.length || message.planExplanation ||
    message.attachments?.length || message.turnDiff || message.corrections?.length || message.subagents?.length ||
    message.blocks.some(visibleBlock))
}

export function SessionProgress({ session }: { session: LocalSession }) {
  const { goal, backgroundTaskCount } = session
  if (!goal && !backgroundTaskCount) return null
  return <div className="work-progress">
    {goal && <details>
      <summary><ChevronRight size={14} /><ListChecks size={15} />
        目标 · {{ active: '进行中', paused: '暂停', blocked: '受阻', usageLimited: '用量受限', budgetLimited: '预算已用完', complete: '已完成' }[goal.status]}
        <span>{goal.objective}</span>
      </summary>
      <AgentText text={goal.objective} />
      {(goal.tokensUsed != null || goal.timeUsedSeconds != null) && <small>{[
        goal.tokensUsed != null && '已用 ' + goal.tokensUsed.toLocaleString() +
          (goal.tokenBudget != null ? ' / ' + goal.tokenBudget.toLocaleString() : '') + ' tokens',
        goal.timeUsedSeconds != null && '用时 ' + Math.round(goal.timeUsedSeconds).toLocaleString() + ' 秒'
      ].filter(Boolean).join(' · ')}</small>}
    </details>}
    {!!backgroundTaskCount && <div role="status"><Timer size={14} />后台等待 · {backgroundTaskCount} 项</div>}
  </div>
}

export function TurnDiff({ diff }: { diff?: string }) {
  const [open, setOpen] = useState(false)
  if (!diff) return null
  return <details className="work-change" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} /><FileDiff size={15} />本轮变更</summary>
    {open && <CodePanel code={diff} language="diff" />}
  </details>
}

const childStatus = new Map<string, [label: string, tone: string]>([
  ['completed', ['完成', 'session-done']], ['succeeded', ['完成', 'session-done']], ['done', ['完成', 'session-done']],
  ['running', ['执行中', 'session-running']], ['inprogress', ['执行中', 'session-running']],
  ['pending', ['待执行', 'session-muted']], ['queued', ['排队中', 'session-muted']],
  ['failed', ['失败', 'session-error']], ['error', ['失败', 'session-error']], ['errored', ['失败', 'session-error']],
  ['cancelled', ['已取消', 'session-muted']], ['interrupted', ['已中断', 'session-error']],
  ['waiting_parent', ['等待答复', 'session-attention']], ['asking', ['等待答复', 'session-attention']],
  ['requires_action', ['待确认', 'session-attention']], ['waiting_approval', ['待确认', 'session-attention']],
  ['shutdown', ['已结束', 'session-done']]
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
  return <div className="work-child-notice" role="status">
    {failed ? '暂时无法读取工作会话。' : loading ? '正在读取工作会话…' : running ? '等待机器人发来进展…' : '暂无可显示的工作记录。'}
    {failed && <button className="small" type="button" onClick={retry}><RotateCw size={15} />重试</button>}
  </div>
}

function WorkerConversation({ agent, sessionId, messageId, chatId, busy, answer, panel, childId }: TaskProps & {
  chatId: string
  childId: string
  panel: RefObject<HTMLDivElement | null>
}) {
  const { spaceKey, robotTrace } = useIIParkStore()
  const [session, setSession] = useState<LocalSession | null>()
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

  if (!session) return <TaskNotice loading={session === undefined} failed={session === null}
    retry={() => { setSession(undefined); retry(n => n + 1) }} />
  const messages = session.messages.filter(hasWorkContent)
  const report = session.subagentReportDone?.summary
  const error = session.lastError || agent.error
  const answerHere: AnswerPrompt | undefined = answer && ((prompt, option, text, options, form, target) =>
    answer(prompt, option, text, options, form, target ?? session.id))
  return <>
    <SessionProgress session={session} />
    {messages.map(m => <WorkMessage key={m.id} message={m} sessionId={session.id} chatId={chatId}
      answer={answerHere} busy={busy} />)}
    {report && report !== error && !messages.some(m => m.role === 'assistant' &&
      (m.text === report || m.blocks.some(b => b.type === 'text' && b.text === report))) &&
      <AgentText text={report} sessionId={session.id} />}
    {error && <div className="work-warning">{error}</div>}
    {!error && !report && !messages.some(m => m.role === 'assistant') &&
      <TaskNotice running={session.status === 'running' || agent.status === 'running'} />}
  </>
}

// Native adapters can attach blocks directly to a turn. Only hydrate a missing
// trace, and never give a read-only trace the controls of a live request.
function InlineWork({ agent, chatId, sessionId, messageId, answer, busy }: TaskProps) {
  const store = useIIParkStore()
  const [trace, setTrace] = useState<LocalMessageBlock[] | null>()
  const [attempt, retry] = useState(0)
  const hydrate = !!chatId && agent.source !== 'iipark' && !agent.childSessionId && !agent.blocks?.length
  useEffect(() => {
    if (!hydrate || !chatId) return
    let closed = false
    const robotId = 's:' + agent.id
    setTrace(undefined)
    void store.robotTrace(chatId, robotId).then(result => {
      if (!closed) setTrace(matchesTrace(result, { parentId: sessionId, messageId, agentId: agent.id })
        ? result.blocks : null)
    }, () => { if (!closed) setTrace(null) })
    return () => { closed = true }
  }, [store, hydrate, chatId, sessionId, messageId, agent.id, agent.status, attempt])
  const blocks = (hydrate ? trace : agent.blocks) ?? []
  const hasContent = agent.message || agent.error || agent.turnDiff || agent.planSteps?.length || agent.planExplanation ||
    blocks.some(visibleBlock)
  return <>
    <WorkPlan steps={agent.planSteps} explanation={agent.planExplanation} />
    <WorkBlocks blocks={blocks} sessionId={sessionId} busy={busy} answer={hydrate ? undefined : answer} />
    {agent.message && !blocks.some(b => b.type === 'text' && b.text.trim() && !b.commentary && !b.plan) &&
      <AgentText text={agent.message} sessionId={sessionId} />}
    {!blocks.some(b => b.type === 'file_change' && b.diff) && <TurnDiff diff={agent.turnDiff} />}
    {agent.error && <div className="danger">{agent.error}</div>}
    {(!hasContent || (hydrate && trace === null)) && <TaskNotice running={agent.status === 'running'}
      loading={hydrate && trace === undefined} failed={hydrate && trace === null} retry={() => retry(n => n + 1)} />}
  </>
}

function Subagent(props: TaskProps) {
  const { agent, sessionId, chatId } = props
  const [open, setOpen] = useState(false)
  const id = useId()
  const row = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const assignment = agent.title || agent.role || agent.description || '子代理'
  const title = agent.sessionTitle && agent.sessionTitle !== assignment
    ? assignment + ' · ' + agent.sessionTitle : assignment
  const pending = !!(agent.pendingApprovalCount || agent.pendingQuestionCount) || agent.blocks?.some(b =>
    (b.type === 'approval' || b.type === 'ask_question') && b.status === 'pending')
  const child = childStatus.get(agent.status?.toLowerCase() ?? '')
  const status = pending ? '待确认' : child?.[0] || agent.status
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
      title={(open ? '收起工作会话 · ' : '展开工作会话 · ') + title} onClick={() => setOpen(v => !v)}>
      <ChevronRight size={15} aria-hidden="true" />
      <span className="work-child-avatar" aria-hidden="true">
        <RobotPortrait id={'s:' + agent.id} source={managed ? 'subagent' : 'native'} fallback={<GitFork size={15} />} />
      </span>
      <span className="work-child-title">{title}</span>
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
  sessionId: string; messageId: string; onRead?: () => void; onError: (message: string) => void
}) {
  const marker = useRef<HTMLSpanElement>(null)
  const callbacks = useRef({ onRead, onError })
  callbacks.current = { onRead, onError }
  useEffect(() => {
    const node = marker.current
    if (!node) return
    let visible = false
    let sent = false
    const mark = () => {
      if (sent || !visible || !node.isConnected || document.hidden || !document.hasFocus() || node.closest('[inert]')) return
      sent = true
      observer.disconnect()
      void window.iipark.sessions.readBossReply(sessionId, messageId)
        .then(() => callbacks.current.onRead?.())
        .catch(e => callbacks.current.onError(e instanceof Error ? e.message : '标为已读失败'))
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
      observer.disconnect()
      window.removeEventListener('focus', mark)
      document.removeEventListener('focusin', mark)
      document.removeEventListener('visibilitychange', mark)
    }
  }, [sessionId, messageId])
  return <span ref={marker} aria-hidden="true" style={{ display: 'block' }} />
}

export function WorkMessage({ message, answer, busy, sessionId, employeeName, chatId }: {
  employeeName?: string
  chatId?: string
  message: LocalMessage; answer?: AnswerPrompt; busy: boolean; sessionId: string
}) {
  if (message.role === 'user' && message.automated) return <AutomaticMessage message={message} />
  const owner = message.role === 'user'
  return <div className="work-message" data-role={message.role}>
    <div className="work-byline">
      <strong>{owner ? '你' : message.role === 'assistant' ? employeeName || '执行代理' : '系统'}</strong>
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
}
