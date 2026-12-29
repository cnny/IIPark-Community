import { computeCacheHitRate } from '@iipark/protocol/usage-metrics'
import { useLanguage, getLanguage, t } from '../state/i18n.js'
import { accountErrorText, accountLabelText, actionError, sessionActionError, ipcError, subscribeWorkSession, useLocalizedError, errorText } from '../state/useLocalizedError.js'
import { useWorkspacePanel } from './workspaceContext.js'
import { ArrowUp, FileText, Paperclip, X } from 'lucide-react'
import {
  useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEventHandler, type ReactEventHandler,
  type ReactNode, type RefObject
} from 'react'
import type { AgentCapabilitiesSnapshot, AgentKind, AgentNativeCommand, LocalAttachment, LocalSession, PromptMentionRef, SwitchSessionConfigPatch } from '../../shared/types.js'
import { isVisionImageAttachment } from '../../shared/attachments.js'
import { projectMounts } from '../../shared/requirement-projects.js'

import type { PromptSelection as Selection } from '../../shared/employees.js'
import { engineLabel } from '../campus/pixels.js'
import { effortLabel, ModelPicker, PermissionPicker, SessionModelButton, SessionModelOptions } from './ModelPicker.js'
import { renderQuotaSummary } from './quotaSummary.js'
import { useIIParkState } from '../state/store.js'

const SUPPORTS_FIELD_SIZING =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')
const TEXTAREA_FIELD_SIZING_STYLE: CSSProperties | undefined = SUPPORTS_FIELD_SIZING
  ? ({ fieldSizing: 'content' } as CSSProperties)
  : undefined

type Person = { id: string; label: string; description?: string; insert: string; choose?: () => void }
type Command = { name: string; label: string; run: () => void; prompt?: Selection }

// Capabilities can outlive their source locale. Only the built-ins from
// getCodexNativeCommands have app-owned captions. Never change the payload.
function commandLabel(command: AgentNativeCommand) {
  if (command.agentType === 'codex' && !command.path && !command.pluginId) {
    if (command.kind === 'workflow' && command.name === 'plan') return t('chat.plan')
    if (command.kind === 'rpc') {
      switch (command.name) {
        case 'goal': return t('main.goalDescription')
        case 'review': return t('chat.review')
        case 'compact': return t('chat.compact')
        case 'fork': return t('chat.fork')
        case 'mcp': return t('chat.mcp')
      }
    }
  }
  return command.description || command.inputHint || command.name
}

const isOrchestration = (id: string, path?: string) => id === 'orchestration' && path === 'iipark://skills/orchestration'
// Draft references go straight into the prompt. Keep display metadata out of
// the payload, including when the same draft is reopened.
const defaultThreads = new WeakSet<PromptMentionRef>()
function mentionLabel(ref: PromptMentionRef) {
  if (defaultThreads.has(ref)) return t('people.newChat')
  return ref.kind === 'skill' && isOrchestration(ref.id, ref.path) ? t('people.orchestrate') : ref.label
}

export interface ChatDraft {
  attachments?: LocalAttachment[]
  selected?: { scope: string; selection: Selection }
}
export function ChatReferences({ selection }: { selection?: Selection }) {
  useLanguage()
  return <>
    {selection?.nativeCommand && <small className="chat-ref">/{selection.nativeCommand.name}</small>}
    {selection?.skills?.map(s => <small key={s.slug + s.path} className="chat-ref">/{s.slug}</small>)}
    {selection?.mentions?.map(m => <small key={m.kind + m.id + (m.path ?? '')} className="chat-ref" title={m.path ?? m.uri}>@{mentionLabel(m)}</small>)}
  </>
}

interface Props {
  memory?: ChatDraft
  value: string
  onChange: (text: string) => void
  onSend: (text: string, attachments: LocalAttachment[], selection: Selection) => Promise<boolean>
  disabled?: boolean
  sendDisabled?: boolean
  placeholder: string
  label: string
  maxLength?: number
  commands: Command[]
  session?: LocalSession | null
  agentType?: AgentKind
  workspacePath?: string
  people?: Person[]
  onFork?: (session: LocalSession) => void
  usage?: LocalSession['usage']
  usageName?: string
  inputRef?: RefObject<HTMLTextAreaElement | null>
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>
  onBlur?: () => void
  onSelect?: ReactEventHandler<HTMLTextAreaElement>
  onClick?: () => void
  tools?: ReactNode
  onAttachmentsChange?: () => void
}

export function ChatImages({ attachments, remove }: {
  attachments?: LocalAttachment[]
  remove?: (id: string) => void
}) {
  const { t } = useLanguage()
  const [preview, setPreview] = useState<LocalAttachment>()
  const popup = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (preview) popup.current?.showModal()
  }, [preview])
  if (!attachments?.length) return null
  return <div className="chat-images">
    {attachments.map(a => <div key={a.id}>
      {a.previewDataUrl ? <button type="button" title={a.name} onClick={() => setPreview(a)}>
        <img src={a.previewDataUrl} alt={a.name} />
      </button> : <span className="chat-file" title={a.name}><FileText size={16} /><bdi>{a.name}</bdi></span>}
      {remove && <button type="button" aria-label={a.kind === 'image' ? t('common.remove') + ' · ' + t('chat.attachedImage') : t('common.remove') + ' · ' + t('workspace.files')} onClick={() => remove(a.id)}><X size={13} /></button>}
    </div>)}
    {preview && <dialog ref={popup} className="chat-image-preview" onClick={() => popup.current?.close()}
      onKeyDown={e => e.stopPropagation()} onClose={() => setPreview(undefined)}>
      <img src={preview.previewDataUrl} alt={preview.name} />
      <button type="button" aria-label={t('common.close') + ' · ' + t('chat.attachedImage')}><X size={20} /></button>
    </dialog>}
  </div>
}

function readFailure(key: string, err: unknown) {
  const message = ipcError(err)
  return () => [t(key), t('people.readFailed'), errorText(message)].join(' · ')
}

function isChatImage(file: File) {
  return file.type.startsWith('image/') &&
    isVisionImageAttachment({ kind: 'image', path: file.name, name: file.name, mimeType: file.type })
}

export async function saveImage(file: File) {
  if (!isChatImage(file)) {
    throw actionError(tr => tr('chat.attachedImage') + ' · PNG, JPEG, WebP, GIF')
  }
  if (file.size > 4 * 1024 * 1024) throw actionError(tr => tr('chat.attachedImage') + ' ≤ ' + (4).toLocaleString(getLanguage().intlLocale, { style: 'unit', unit: 'megabyte' }))
  const reader = new FileReader()
  const dataBase64 = await new Promise<string>((resolve, reject) => {
    reader.onerror = () => reject(actionError(tr => tr('chat.attachedImage') + ' · ' + tr('people.readFailed')))
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
  const attachment = await window.iipark.workspace.saveClipboardImage({ dataBase64, mimeType: file.type })
  return { ...attachment, name: file.name || attachment.name }
}

export function contextUsageLabel(usage: LocalSession['usage'] | undefined, language = getLanguage()) {
  const { t, intlLocale } = language
  if (!usage) return t('chat.pendingUsage')
  const fields = [t('chat.context')]
  if (usage.percentageOnly || usage.contextWindow > 0) {
    fields.push((usage.percent / 100).toLocaleString(intlLocale, { style: 'percent', maximumFractionDigits: 2 }))
  }
  if (!usage.percentageOnly) {
    const used = usage.usedTokens.toLocaleString(intlLocale)
    fields.push(t('chat.tokens') + ' ' + (usage.contextWindow > 0
      ? '\u2066' + used + ' / ' + usage.contextWindow.toLocaleString(intlLocale) + '\u2069'
      : used + ' · ' + t('chat.capacity') + ' · ' + t('common.unknown')))
    if (typeof usage.cumulativeInputTokens === 'number' && Number.isFinite(usage.cumulativeInputTokens) && usage.cumulativeInputTokens >= 0) {
      const cumInput = usage.cumulativeInputTokens
      const cumCached = typeof usage.cumulativeCachedTokens === 'number' && Number.isFinite(usage.cumulativeCachedTokens) && usage.cumulativeCachedTokens > 0
        ? usage.cumulativeCachedTokens : 0
      const cumWrite = typeof usage.cumulativeCacheWriteTokens === 'number' && Number.isFinite(usage.cumulativeCacheWriteTokens) && usage.cumulativeCacheWriteTokens > 0
        ? usage.cumulativeCacheWriteTokens : 0
      const cumOutput = typeof usage.cumulativeOutputTokens === 'number' && Number.isFinite(usage.cumulativeOutputTokens) && usage.cumulativeOutputTokens > 0
        ? usage.cumulativeOutputTokens : 0
      const inputIncludesCached = usage.inputIncludesCached !== undefined
        ? usage.inputIncludesCached
        : !(cumCached > cumInput || cumWrite > 0)
      const totalPromptInput = inputIncludesCached
        ? Math.max(cumInput, cumCached) + cumWrite
        : cumInput + cumCached + cumWrite
      const cumulativeTotal = totalPromptInput + cumOutput
      if (cumulativeTotal > 0) {
        fields.push('\u2066Σ ' + cumulativeTotal.toLocaleString(intlLocale) + '\u2069')
      }
    }
    const hitRate = typeof usage.cacheHitRate === 'number' && Number.isFinite(usage.cacheHitRate)
      ? Math.min(100, Math.max(0, usage.cacheHitRate))
      : (usage.cumulativeInputTokens !== undefined || usage.cumulativeCachedTokens !== undefined || usage.cumulativeCacheWriteTokens !== undefined
        ? computeCacheHitRate({
            inputTokens: usage.cumulativeInputTokens,
            cachedTokens: usage.cumulativeCachedTokens,
            cacheWriteTokens: usage.cumulativeCacheWriteTokens,
            inputIncludesCached: usage.inputIncludesCached
          })
        : computeCacheHitRate({
            inputTokens: usage.inputTokens,
            cachedTokens: usage.cachedTokens,
            cacheWriteTokens: usage.cacheWriteTokens,
            inputIncludesCached: usage.inputIncludesCached
          }))
    if (hitRate !== null) {
      fields.push('Cache ' + (hitRate / 100).toLocaleString(intlLocale, { style: 'percent', maximumFractionDigits: 1 }))
    }
  }
  if (usage.requestCredits != null) {
    fields.push(t('chat.request'), t('providers.credits') + ' ' + usage.requestCredits.toLocaleString(intlLocale, { maximumFractionDigits: 10 }))
  }
  return fields.join(' · ')
}

function ContextUsage({ usage, name }: { usage: LocalSession['usage']; name?: string }) {
  const language = useLanguage()
  const percent = usage && (usage.percentageOnly || usage.contextWindow > 0) ? usage.percent : null
  const label = (name ? '\u2068' + name + '\u2069 · ' : '') + contextUsageLabel(usage, language)
  return <span className="chat-capacity" tabIndex={0} role="img" aria-label={label}>
    {name && <small dir="auto">{name}</small>}
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" strokeWidth="2.2" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" opacity={percent === null ? 0.55 : 0.32}
        strokeDasharray={percent === null ? '2.7 2' : undefined} />
      {percent !== null && <circle cx="8" cy="8" r="6" pathLength="100" stroke="var(--teal)"
        strokeDasharray={`${percent} 100`} transform="rotate(-90 8 8)" />}
    </svg>
    <span aria-hidden="true">{label}</span>
  </span>
}

export function ChatComposer({
  memory, value, onChange, onSend, disabled, sendDisabled, placeholder, label, maxLength, commands, session, usage = session?.usage, usageName, tools,
  inputRef, onBlur, onSelect, onKeyDown, onClick, onAttachmentsChange, agentType: kind, workspacePath, people = [], onFork
}: Props) {
  const language = useLanguage()
  const { t, intlLocale, locale } = language
  const localRef = useRef<HTMLTextAreaElement>(null)
  const input = inputRef ?? localRef
  const fileInput = useRef<HTMLInputElement>(null)
  const referenceInput = useRef<HTMLInputElement>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  const [attachments, setAttachmentState] = useState<LocalAttachment[]>(memory?.attachments ?? [])
  const setAttachments = (next: LocalAttachment[]) => {
    if (memory) memory.attachments = next
    setAttachmentState(next)
  }
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useLocalizedError()
  const agentType = session?.agentType ?? kind
  const sendWithModifier = useIIParkState(s => s.settings?.sendKey === 'cmd_enter')
  const isMac = useIIParkState(s => s.appInfo?.isMac)
  const newlineKey = sendWithModifier ? 'Enter' : 'Shift + Enter'
  const sendKey = sendWithModifier ? (isMac ? '⌘ Enter' : 'Ctrl + Enter') : 'Enter'
  const cwd = session?.workspacePath ?? workspacePath
  const profile = useIIParkState(state => agentType && state.accounts?.providers[agentType as keyof typeof state.accounts.providers])
  const quota = useIIParkState(state => agentType && state.quota?.providers[agentType])
  const account = profile?.activeAccountId
  const activeAccount = profile?.accounts.find(a => a.id === account)
  const [modelOpen, setModelOpen] = useState(false)
  const catalog = useIIParkState(s => session && s.catalog[session.agentType])
  const modelId = session?.modelId || catalog?.defaultModelId
  const model = modelId ? catalog?.models.find(m => m.id === modelId)
    : catalog?.models.find(m => m.isDefault) ?? catalog?.models[0]
  const effort = effortLabel(model, session?.reasoningEffort)
  const configurable = session?.employeeChatBotId || session?.bossChat
  const mounts = session?.permissionMode === 'full_auto' ? projectMounts(session) : []
  const restricted = mounts.some(m => m.access === 'read')
  const scope = JSON.stringify([agentType, cwd, account, session?.id, session && projectMounts(session).map(m => m.projectId)])
  const [selected, setSelected] = useState(memory?.selected)
  const selection = selected?.scope === scope ? selected.selection : {}
  const setSelection = (next: Selection) => {
    const entry = { scope, selection: next }
    if (memory) memory.selected = entry
    setSelected(entry)
    onAttachmentsChange?.()
  }
  const [picker, setPicker] = useState<{ kind: '/' | '@' | 'skills'; start: number; end: number; query: string }>()
  const [index, setIndex] = useState(0)
  const [caps, setCaps] = useState<AgentCapabilitiesSnapshot>()
  const refreshCapabilities = useRef<(() => void) | undefined>(undefined)
  const [resources, setResources] = useState<PromptMentionRef[]>([])
  const [searching, setSearching] = useState(false)
  const [loadingCaps, setLoadingCaps] = useState(false)
  const [infoType, setInfo] = useState<'compact' | 'mcp' | 'status' | 'usage' | ''>('')
  const info = infoType === 'compact' ? t('chat.compact') + ' · ' + t('common.done')
    : infoType === 'mcp' ? caps?.mcpServers.map(m => [m.name, t('chat.tools'), m.toolsCount.toLocaleString(intlLocale)].join(' · ')).join(' / ') || 'MCP · ' + t('common.unavailable')
    : infoType === 'status' ? [
      agentType && engineLabel(agentType), modelId, effort,
      (profile && accountErrorText(locale, profile)) || (activeAccount && accountLabelText(locale, activeAccount)) || (profile && t('chat.addAccount')),
      contextUsageLabel(usage, language)
    ].filter(Boolean).join(' · ')
    : infoType === 'usage' ? renderQuotaSummary(quota) + ' · ' + contextUsageLabel(usage, language) : ''
  const busy = sending || loading || disabled
  const hasFileRef = selection.mentions?.some(m => m.kind === 'file')
  const canSend = !busy && !sendDisabled && (!!value.trim() || attachments.length > 0 || hasFileRef || (!!session && (!!selection.nativeCommand || !!selection.skills?.length)))
  const focus = (at?: number) => requestAnimationFrame(() => {
    input.current?.focus({ preventScroll: true })
    if (at !== undefined) input.current?.setSelectionRange(at, at)
  })
  const workspace = useWorkspacePanel()
  const composerInsertRef = useRef<(ref: { path?: string; text?: string }) => void>(() => {})
  composerInsertRef.current = ({ path, text }) => {
    if (path) {
      const mentions = selection.mentions ?? []
      if (!mentions.some(m => m.kind === 'file' && m.path === path)) {
        setSelection({ ...selection, mentions: [...mentions, { kind: 'file', id: path, path, label: path.split('/').pop() || path }] })
      }
    }
    if (text) onChange((value ? value + '\n' : '') + text + '\n')
    setModelOpen(false)
    setPicker(undefined)
    focus()
  }
  useLayoutEffect(() => {
    if (!workspace) return
    const handler = (ref: { path?: string; text?: string }) => composerInsertRef.current(ref)
    workspace.composer.current = handler
    return () => {
      if (workspace.composer.current === handler) workspace.composer.current = null
    }
  }, [workspace])
  const close = () => { setPicker(undefined); setIndex(0) }
  const detect = (next: string, end: number) => {
    setModelOpen(false)
    const before = next.slice(0, end)
    const token = /(?:^|[^a-zA-Z0-9_@.])@([^@\s，。！？、]*)$/u.exec(before)
    const slash = /(?:^|\s)\/([^\s/]*)$/.exec(before)
    const query = token?.[1] ?? slash?.[1]
    setIndex(0)
    setPicker(query === undefined ? undefined : { kind: token ? '@' : '/', start: end - query.length - 1, end, query })
  }
  const open = !!picker
  const mention = picker?.kind === '@'
  const query = picker?.query.toLowerCase() ?? ''
  const replaceToken = (token: string) => {
    if (!picker) return
    onChange(value.slice(0, picker.start) + token + value.slice(picker.end))
    focus(picker.start + token.length)
  }
  const runAction = async (run: () => Promise<void>) => {
    if (busy) return
    setSending(true)
    setError('')
    try { await run() } catch (e) { setError(ipcError(e)) }
    finally { setSending(false) }
  }
  const switchConfig = (patch: SwitchSessionConfigPatch) => {
    if (!session) return
    void runAction(async () => {
      const updated = await window.iipark.sessions.switchConfig(session.id, patch)
      if (!updated) throw actionError(tr => tr('app.chat') + ' · ' + tr('common.saveError'))
    })
  }
  const native: Command[] = []
  const skillChoices = caps?.skills ?? []
  for (const c of caps?.commands ?? []) {
    // A path-backed entry has its own choice below. Use the exact file if the name is ambiguous.
    if (c.kind === 'skill' && c.path && skillChoices.some(s => s.path === c.path) &&
        skillChoices.some(s => s.slug === c.name && s.path !== c.path)) continue
    const command = { name: c.name, label: (skillChoices.some(s => s.slug === c.name && s.path !== c.path) ? t('chat.commands') + ' · ' : '') +
      commandLabel(c) }
    if (c.kind === 'skill' || (session && c.kind !== 'rpc') || (session && (c.name === 'goal' || c.name === 'review'))) {
      const prompt = { skills: undefined, nativeCommand: c }
      native.push({ ...command, prompt, run: () => setSelection({ ...selection, ...prompt }) })
    } else if (session && c.name === 'compact') {
      native.push({ ...command, run: () => void runAction(async () => {
        const result = await window.iipark.sessions.compact(session.id)
        if (!result.ok) throw sessionActionError(tr => tr('chat.compact') + ' · ' + tr('common.failed'), result)
        setInfo('compact')
      }) })
    } else if (session && c.name === 'fork' && onFork) {
      native.push({ ...command, run: () => void runAction(async () => {
        const fork = await window.iipark.sessions.fork(session.id)
        if (!fork) throw actionError(tr => tr('chat.fork') + ' · ' + tr('common.failed'))
        onFork(fork)
      }) })
    } else if (c.name === 'mcp') {
      native.push({ ...command, run: () => setInfo('mcp') })
    }
  }
  const refs: PromptMentionRef[] = [...resources]
  for (const skill of skillChoices) {
    if (!skill.path) continue
    refs.push({ kind: 'skill', id: skill.slug, label: skill.name || skill.slug, path: skill.path })
    if (native.some(c => c.prompt?.nativeCommand?.path === skill.path)) continue
    const duplicates = skillChoices.filter(s => s.slug === skill.slug)
    const sameSource = duplicates.some(s => s.path !== skill.path && s.sourceLabel === skill.sourceLabel)
    const local = skill.source === 'local' && !skill.pluginId
    const source = sameSource ? skill.path
      : local && skill.scope === 'company' ? t('people.park')
      : local && skill.scope === 'employee' ? t('people.exclusive')
      : local && skill.scope === 'global' ? t('people.device')
      : skill.sourceLabel ?? skill.scope ?? skill.path
    const detail = duplicates.length > 1 || native.some(c => c.name === skill.slug) ? source + ' · ' : ''
    const prompt = { nativeCommand: undefined, skills: [
      { slug: skill.slug, name: skill.name, source: skill.source, path: skill.path }
    ] }
    const description = isOrchestration(skill.slug, skill.path) ? t('people.orchestrateHelp') : skill.description || skill.name
    native.push({ name: skill.slug, label: detail + description, prompt,
      run: () => setSelection({ ...selection, ...prompt }) })
  }
  if (session && caps) {
    for (const plugin of caps.plugins) if (plugin.enabled && plugin.installed) refs.push({ kind: 'plugin', id: plugin.id, label: plugin.displayName || plugin.name, uri: plugin.uri })
    for (const app of caps.apps) if (app.enabled && app.callable) refs.push({ kind: 'app', id: app.id, label: app.name, uri: app.uri })
    for (const server of caps.mcpServers) {
      refs.push({ kind: 'mcp', id: server.name, label: server.name, uri: 'mcp://' + server.name })
      for (const r of server.resources ?? []) refs.push({ kind: 'mcp', id: r.uri, label: r.name, uri: r.uri })
    }
  }
  const refLabels = { file: t('workspace.files'), folder: t('projects.folder'), plugin: t('chat.plugin'), skill: t('campus.skills'), thread: t('app.chat'), mcp: 'MCP', app: t('chat.apps'), memory: t('people.memory') }
  // Orca native-chat composer commands. A live provider's commands take precedence.
  const builtins: Command[] = [
    { name: 'mention', label: t('chat.hint'), run: () => {
      const start = picker?.start ?? value.length
      setPicker({ kind: '@', start, end: start, query: '' })
    } },
    { name: 'skills', label: t('people.agent'), run: () => {
      const start = picker?.start ?? value.length
      setPicker({ kind: 'skills', start, end: start, query: '' })
    } },
    { name: 'status', label: t('chat.status'), run: () => setInfo('status') },
    { name: 'usage', label: t('providers.quota') + ' · ' + t('chat.context'),
      run: () => setInfo('usage') }
  ]
  if (session) builtins.push({ name: 'model', label: t('providers.model') + ' · ' + t('providers.effort'), run: () => setModelOpen(true) })
  const choices: Command[] = mention ? [
    ...people.map(p => ({ name: p.label, label: p.description || t('providers.employee'), run: () => {
      if (p.choose) p.choose()
      else replaceToken(p.insert + ' ')
    } })),
    ...refs.map(ref => ({ name: mentionLabel(ref), label: refLabels[ref.kind] + ' · ' + (ref.path ?? ref.uri ?? mentionLabel(ref)), run: () => {
      replaceToken('')
      const mentions = selection.mentions ?? []
      if (!mentions.some(m => m.kind === ref.kind && m.id === ref.id && (ref.kind !== 'skill' || m.path === ref.path))) setSelection({ ...selection, mentions: [...mentions, ref] })
    } })),
    { name: t('main.fileSelect'), label: t('chat.file'), run: () => {
      replaceToken('')
      referenceInput.current?.click()
    } }
  ] : picker?.kind === 'skills' ? native.filter(c => c.prompt?.skills || c.prompt?.nativeCommand?.kind === 'skill')
    : [...native, ...builtins.filter(b => !native.some(c => c.name === b.name)), ...commands]
  const filtered = query ? choices.filter(c => c.name.toLowerCase().includes(query) || c.label.toLowerCase().includes(query))
    .sort((a,b) => Number(b.name.toLowerCase().startsWith(query)) - Number(a.name.toLowerCase().startsWith(query))) : choices
  const active = Math.min(index, filtered.length - 1)
  const selectedName = selection.nativeCommand?.name ?? selection.skills?.[0]?.slug

  useEffect(() => {
    if (SUPPORTS_FIELD_SIZING) return
    const frame = requestAnimationFrame(() => {
      const el = input.current
      if (el) {
        el.style.height = 'auto'
        el.style.height = el.scrollHeight + 'px'
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [value, input])
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  useEffect(() => {
    wrapper.current?.querySelector('.chat-commands [aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [active, open, query])
  useEffect(() => { setModelOpen(false) }, [session?.id])
  useEffect(() => {
    setCaps(undefined)
    setInfo('')
    if (!agentType) return
    let live = true
    let request = 0
    const load = () => {
      const id = ++request
      setLoadingCaps(true)
      void window.iipark.providers.capabilities({ agentType, cwd, sessionId: session?.id }).then(all => {
        if (live && request === id) setCaps(all[agentType])
      }).catch(err => {
        if (live && request === id) setError(readFailure('chat.commands', err))
      }).finally(() => { if (live && request === id) setLoadingCaps(false) })
    }
    refreshCapabilities.current = load
    load()
    const off = session?.id && subscribeWorkSession(e => {
      if (e.type === 'available_commands_updated' && e.sessionId === session.id) load()
    })
    return () => { live = false; refreshCapabilities.current = undefined; if (off) off() }
  }, [scope, activeAccount?.lastAuthenticatedAt])
  useEffect(() => {
    if (open) refreshCapabilities.current?.()
  }, [open])

  useEffect(() => {
    setResources([])
    if (!mention || !agentType) return
    let live = true
    setSearching(true)
    const timer = setTimeout(() => {
      void Promise.all([
        window.iipark.workspace.searchFiles(agentType, cwd, query),
        session ? window.iipark.sessions.list(session.spaceKey) : Promise.resolve([])
      ]).then(([files, threads]) => {
        if (!live) return
        setResources([
          ...files.map(f => ({ kind: f.isDirectory ? 'folder' as const : 'file' as const, id: f.path, label: f.name, path: f.path })),
          ...threads.filter(thread => thread.id !== session?.id && thread.employeeChatBotId)
            .map(thread => {
              const ref: PromptMentionRef = { kind: 'thread', id: thread.id, label: thread.title }
              if (thread.titleSource === 'default') defaultThreads.add(ref)
              return ref
            })
        ])
      }).catch(err => { if (live) setError(readFailure('chat.refs', err)) })
        .finally(() => { if (live) setSearching(false) })
    }, 90)
    return () => { live = false; clearTimeout(timer) }
  }, [mention, query, agentType, cwd, session?.id, session?.spaceKey, account])

  const add = async (files: File[]) => {
    if (!files.length || loading || sending) return
    setLoading(true)
    setError('')
    try {
      const saved = await Promise.all(files.map(file =>
        isChatImage(file) ? saveImage(file) : window.iipark.workspace.saveAttachmentFile(file)))
      setAttachments([...attachments, ...saved])
      onAttachmentsChange?.()
    } catch (e) {
      setError(ipcError(e))
    } finally {
      setLoading(false)
      focus()
    }
  }
  const choose = (command: Command) => {
    close()
    if (!mention && picker && picker.end > picker.start) replaceToken('')
    command.run()
    focus()
  }
  const submit = async () => {
    if (!canSend) return
    setSending(true)
    setError('')
    close()
    try {
      // Resolve a typed or pasted /command with arguments exactly as the picker does.
      const first = !selectedName && value.startsWith('/') ? value.split(/\s/, 1)[0] : undefined
      const matching = first ? native.filter(c => c.prompt && '/' + c.name === first) : []
      if (matching.length > 1) {
        setPicker({ kind: '/', start: 0, end: first!.length, query: first!.slice(1) })
        throw actionError(tr => tr('chat.duplicate'))
      }
      const typed = matching[0]
      if (session?.status === 'running' && session.backgroundTaskCount && (typed?.prompt?.nativeCommand || selection.nativeCommand)) {
        throw actionError(tr => tr('chat.finish'))
      }
      const text = (typed ? value.slice(typed.name.length + 1) : value).trim() ||
        // Existing model prompts are part of the outgoing message.
        (attachments.length ? '请查看附件。' : hasFileRef ? '请查看引用的文件。' : '')
      if (await onSend(text, attachments, typed ? { ...selection, ...typed.prompt } : selection)) {
        onChange('')
        setAttachments([])
        setSelection({})
      }
    } catch (e) {
      setError(ipcError(e))
    } finally {
      setSending(false)
      focus()
    }
  }

  return <div className="chat-input" ref={wrapper}
    onKeyDown={e => {
      if (modelOpen && e.key === 'Escape' && !e.nativeEvent.isComposing) {
        e.stopPropagation()
        setModelOpen(false)
        focus()
      }
    }}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
    onDrop={e => {
      if (!e.dataTransfer.files.length) return
      e.preventDefault()
      void add(Array.from(e.dataTransfer.files))
    }}>
    {open && <div className="chat-commands" role="listbox" aria-label={mention ? t('chat.refs') : t('chat.commands')}>
      {filtered.map((c, i) => <button type="button" role="option" key={c.name + i} title={c.label}
        aria-selected={active === i} onMouseDown={e => e.preventDefault()}
        onMouseMove={() => setIndex(i)} onClick={() => choose(c)}>
        <code>{mention ? '@' : '/'}{c.name}</code><span>{c.label}</span>
      </button>)}
      {!filtered.length && <small>{loadingCaps || (mention && searching) ? t('campus.searching') : mention ? t('chat.refs') + ' · ' + t('campus.noMatches') : picker?.kind === 'skills' ? t('campus.skills') + ' · ' + t('common.unavailable') : t('chat.commands') + ' · ' + t('campus.noMatches')}</small>}
    </div>}
    {modelOpen && session && <SessionModelOptions setOpen={setModelOpen}>
      <ModelPicker compact lockAgent={!configurable} value={session} disabled={busy || session.status === 'running'}
        onChange={next => { if (next) switchConfig(next) }} />
      {configurable && <small>{t('chat.summary')}</small>}
    </SessionModelOptions>}
    {info && <div role="status" className="chat-ref">{info} <button type="button" aria-label={t('common.close')} onClick={() => setInfo('')}><X size={12} /></button></div>}
    {error && <div role="alert" className="inline-error">{error}</div>}
    <ChatImages attachments={attachments} remove={loading || sending ? undefined : id => {
      setAttachments(attachments.filter(a => a.id !== id))
      onAttachmentsChange?.()
    }} />
    {selectedName && <button type="button" className="small chat-selection" disabled={busy} aria-label={t('common.remove') + ' · /' + selectedName} title={selection.skills?.[0]?.path ?? selection.nativeCommand?.path}
      onClick={() => { setSelection({mentions: selection.mentions}); focus() }}>/{selectedName} <X size={12} /></button>}
    {selection.mentions?.map((item, i) => <button key={item.kind + item.id + (item.path ?? '')} type="button" className="small chat-selection"
      disabled={busy} aria-label={t('common.remove') + ' · ' + mentionLabel(item)} title={item.path ?? item.uri} onClick={() => {
        setSelection({ ...selection, mentions: selection.mentions?.filter((_, j) => j !== i) })
        focus()
      }}>@{mentionLabel(item)}<X size={12} /></button>)}
    <textarea ref={input} rows={1} style={TEXTAREA_FIELD_SIZING_STYLE} value={value} aria-label={label} maxLength={maxLength}
      aria-description={'\u2066' + newlineKey + '\u2069 ' + t('settings.newline')}
      placeholder={placeholder} readOnly={sending} onSelect={onSelect} onClick={e => { onClick?.(); detect(value, e.currentTarget.selectionStart) }} onBlur={onBlur}
      onPaste={e => {
        const files = Array.from(e.clipboardData.files)
        if (!files.length) return
        e.preventDefault()
        void add(files)
      }}
      onChange={e => {
        const next = e.target.value
        detect(next, e.target.selectionStart)
        setError('')
        onChange(next)
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        onKeyDown?.(e)
        if (e.defaultPrevented) return
        if (open && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
        } else if (open && filtered.length && ['ArrowUp', 'ArrowDown', 'Enter', 'Tab'].includes(e.key) && !e.shiftKey) {
          e.preventDefault()
          if (e.key === 'Enter' || e.key === 'Tab') choose(filtered[active])
          else setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length)
        } else if (e.key === 'Enter' && !e.shiftKey && (!sendWithModifier || (isMac ? e.metaKey : e.ctrlKey))) {
          e.preventDefault()
          if (!e.repeat) void submit()
        }
      }} />
    <div className="chat-tools">
      <input ref={referenceInput} type="file" multiple hidden onChange={e => {
        const mentions = [...selection.mentions ?? []]
        for (const file of Array.from(e.target.files ?? [])) {
          const path = window.iipark.workspace.pathForFile(file)
          if (path && !mentions.some(m => m.kind === 'file' && m.path === path)) {
            mentions.push({ kind: 'file', id: path, path, label: file.name })
          }
        }
        setSelection({ ...selection, mentions })
        e.target.value = ''
        focus()
      }} />
      <input ref={fileInput} type="file" hidden multiple
        onChange={e => { void add(Array.from(e.target.files ?? [])); e.target.value = '' }} />
      <button type="button" className="chat-attach" aria-label={t('chat.add')} disabled={loading || sending}
        title={t('chat.add')} onClick={() => fileInput.current?.click()}>
        <Paperclip size={16} /><span>{loading ? t('common.loading') : t('chat.attachment')}</span>
      </button>
      {configurable && <>
        <SessionModelButton agent={session.agentType} model={model?.displayName || modelId || t('providers.defaultModel')}
          effort={effort} showAgent={!!session.bossChat} fast={session.serviceTier === 'priority'}
          open={modelOpen} disabled={busy || session.status === 'running'}
          onClick={() => { close(); setModelOpen(!modelOpen) }} />
        <PermissionPicker aria-label={t('providers.access')} className="chat-permission" disabled={busy || session.status === 'running'}
          value={restricted ? '' : session.permissionMode}
          placeholder={mounts.every(m => m.access === 'read') ? t('people.project') + ' · ' + t('workspace.readOnly') : t('chat.partial')}
          onChange={permissionMode => switchConfig({ permissionMode })} />
      </>}
      {tools}
      <small><bdi dir="ltr">{newlineKey}</bdi> {t('settings.newline')}</small>
      {usage !== undefined && <ContextUsage usage={usage} name={usageName} />}
      <button type="button" className="primary" disabled={!canSend}
        title={t('chat.sendNow') + ' · \u2066' + sendKey + '\u2069'} onClick={() => void submit()}>
        <ArrowUp size={16} />{t('chat.sendNow')}
      </button>
    </div>
  </div>
}
