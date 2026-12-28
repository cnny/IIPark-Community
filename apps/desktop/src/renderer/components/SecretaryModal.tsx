import { displaySecretaryNotice } from '../../shared/main-display.js'
import { commandError, commandErrors, dispatchFailureText, personaLabel, secretaryTitle } from './peopleText.js'
import { confirmation, InterviewActions, preview, proposalInfo, type SecretaryExtras } from './editionProposal.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { getLanguage, t as tr, useLanguage } from '../state/i18n.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import { selectableAgents } from '../state/providerAccess.js'
import { AgentText } from './AgentText.js'
import type { ParkNotice } from './SoulToast.js'
import { WorkBlocks } from './WorkTrace.js'
import { TaskProgress } from './TaskProgress.js'
import { DialogLayer } from './DialogLayer.js'
import { ChatComposer, ChatImages, ChatReferences, type ChatDraft } from './ChatComposer.js'
import type { LocalAttachment, PermissionMode } from '../../shared/types.js'
import '../styles/office-chats.css'
import { X, ArrowDown, ArrowRight, Eye, ListChecks, Maximize2, Minimize2, RefreshCw, UserRoundPlus } from 'lucide-react'
import { IIParkSelect } from './IIParkSelect.js'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  MAX_SECRETARY_THREADS,
  SECRETARY_PRESETS,
  type AgentModelSelection,
  type CompanyCommand,
  type CompanyCommandResult,
  type EditionFields,
  type DispatchMountSpec,
  type SecretaryCard,
  type SecretaryEntry,
  type SecretaryPresetId,
  type SecretaryThread
} from '../../shared/company.js'
import { DEFAULT_EMPLOYEE_PERMISSION, employeeHireSettings, isDeliveryState, type PromptSelection } from '../../shared/employees.js'
import { engineLabel, LinxiPortrait, PixelAvatar, IIParkIcon, type LinxiMood } from '../campus/pixels.js'
import {
  createRequestTracker,
  dispatchPlanAllDispatched,
  dispatchRecovery,
  dispatchRows,
  latestCardMessageIds,
  parseDirect,
  retryFirstMode,
  selectMounts,
  toggleMount,
  type DispatchPlanItem
} from '../state/logic.js'
import { playIIParkCue, useIIParkState, useIIParkStore } from '../state/store.js'
import { effortLabel, ModelPicker, PermissionPicker } from './ModelPicker.js'

interface HireDraft {
  name: string
  title: string
  config: AgentModelSelection | null
  permissionMode: PermissionMode
  thenGoal: string
  thenMounts: DispatchMountSpec[]
}

export interface SecretaryModalProps extends SecretaryExtras {
  initialFile?: { path: string; project: string }
  initialMentionBotId?: string
  initialThreadId?: string
  focusPending?: boolean
  onRecruited: (botId: string) => void
  onInterview: (threadId: string) => void
  onClose: () => void
  onNavigateMeeting: (id: string) => void
  onNavigateStudio: (botId: string, taskId?: string) => void
  onOpenNotebook: (botId: string) => void
  onSettings: () => void
  onNotify: (msg: string | ParkNotice) => void
}

const DEFAULT_SUGGESTIONS = [
  { name: 'plan', icon: ListChecks, get label() { return tr('people.prioritize') }, makeDraft: () => tr('people.planDraft') },
  { name: 'hire', icon: UserRoundPlus, get label() { return tr('people.assess') }, makeDraft: () => tr('people.hireDraft') }
]

const greetings: Record<SecretaryPresetId, string> = {
  linxi: 'people.helloLinxi', shenyu: 'people.helloShenyu', tangli: 'people.helloTangli',
  guyan: 'people.helloGuyan', chengyao: 'people.helloChengyao', jiangye: 'people.helloJiangye'
}

function secretaryGreeting(secretary?: SecretaryEntry) {
  const preset = SECRETARY_PRESETS.find(p => p.id === secretary?.presetId)
  return preset && preset.persona.personality === secretary?.persona?.personality
    ? tr(greetings[preset.id])
    : tr('people.hello')
}

export function SecretaryModal({
  initialFile,
  initialMentionBotId,
  initialThreadId,
  focusPending,
  onRecruited,
  onInterview,
  onClose,
  onNavigateMeeting,
  onNavigateStudio,
  onOpenNotebook,
  onSettings,
  onNotify,
  ...extras
}: SecretaryModalProps) {
  const { locale, intlLocale } = useLanguage()
  const n = (count: number) => count.toLocaleString(intlLocale)
  const directFormat = '\u2066@\u2068' + tr('providers.employee') + '\u2069 #\u2068' + tr('people.project') + '\u2069 \u2068' + tr('people.task') + '\u2069\u2069'
  const store = useIIParkStore()
  const hud = useIIParkState((s) => s.hud)
  const replies = useIIParkState(s => s.secretaryReplies)
  const { selection: appDefaultSelection, kinds } = useProviderChoices()
  const catalog = useIIParkState((s) => s.catalog)

  const secretary = hud?.secretary
  const roster = (hud?.roster ?? []).filter((r) => !r.retired)
  const projects = hud?.projects ?? []
  const threads = hud?.threads ?? []
  const tasks = hud?.tasks ?? []
  const soundEnabled = hud?.config.ui.soundEnabled ?? true

  const [activeThreadId, setActiveThreadId] = useState<string | null>(initialThreadId ?? threads[0]?.id ?? null)
  const [thread, setThread] = useState<SecretaryThread | null>(null)
  const [loadingThread, setLoadingThread] = useState(false)
  const [loadError, setLoadError] = useLocalizedError()
  const [draft, setDraft] = useState('')
  const [disambiguatedBotId, setDisambiguatedBotId] = useState<string | undefined>(undefined)
  const [sending, setSending] = useState(false)
  const [busyCardId, setBusyCardId] = useState<string | null>(null)
  const [error, setError] = useLocalizedError()

  const [planDrafts, setPlanDrafts] = useState<Record<string, DispatchPlanItem[]>>({})
  const [hireDrafts, setHireDrafts] = useState<Record<string, HireDraft>>({})

  const [configuring, setConfiguring] = useState(false)
  const savingConfig = useRef<Promise<CompanyCommandResult> | null>(null)
  const [opening, setOpening] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const loadVersion = useRef(0)
  const drafts = useRef(new Map<string, ChatDraft & { text: string; botId?: string }>())
  if (activeThreadId && !drafts.current.has(activeThreadId)) drafts.current.set(activeThreadId, { text: '' })
  const followHistory = useRef(true)
  const pendingTarget = useRef(focusPending ? initialThreadId : undefined)
  const [unread, setUnread] = useState(false)
  const [composerVersion, setComposerVersion] = useState(0)
  const trackerRef = useRef(createRequestTracker())
  const historyRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const initAppliedRef = useRef(false)

  const activeThreadSummary = threads.find((t) => t.id === activeThreadId)
  const threadConfig = (thread ?? activeThreadSummary)?.config ?? null
  const inherited = secretary?.config ?? appDefaultSelection
  const effective = threadConfig ?? inherited
  const effectiveModelHint = useMemo(() => {
    const cfg = effective
    if (!cfg || !kinds.includes(cfg.agentType)) return tr('providers.setup')
    const agentName = engineLabel(cfg.agentType)
    const agentCatalog = catalog[cfg.agentType]
    const models = agentCatalog?.models ?? []
    const modelId = cfg.modelId ?? agentCatalog?.defaultModelId
    const matched = modelId
      ? models.find(m => m.id === modelId)
      : models.find(m => m.isDefault) ?? models[0]
    const modelLabel = matched?.displayName || modelId || tr('providers.defaultModel')
    return [agentName, modelLabel, effortLabel(matched, cfg.reasoningEffort), cfg.serviceTier === 'priority' && tr('providers.fast')].filter(Boolean).join(' · ')
  }, [effective, kinds, catalog, locale])

  const loadThread = useCallback(
    async (threadId: string) => {
      const version = ++loadVersion.current
      setLoadingThread(true)
      try {
        const res = await store.command({ action: 'secretary_thread', threadId })
        if (version !== loadVersion.current) return
        if (!res.thread) throw new Error()
        setLoadError(null)
        setThread(res.thread)
      } catch (err) {
        if (version !== loadVersion.current) return
        // A failed refresh must not reactivate a possibly settled plan. Offer the thread retry.
        setThread(previous => previous?.cards.some(c => c.status === 'pending' && c.action.kind === 'dispatch_plan')
          ? null : previous)
        setLoadError(err instanceof Error && err.message ? ipcError(err) : t => t('people.readFailed') + ' · ' + t('common.retry'))
      } finally {
        if (version === loadVersion.current) setLoadingThread(false)
      }
    },
    [store]
  )

  const switchThread = (id: string) => {
    if (id === activeThreadId) return
    loadVersion.current++
    if (activeThreadId) Object.assign(drafts.current.get(activeThreadId)!, { text: draft, botId: disambiguatedBotId })
    const saved = drafts.current.get(id)
    setDraft(saved?.text ?? '')
    setDisambiguatedBotId(saved?.botId)
    setThread(null)
    setLoadError(null)
    setError(null)
    setActiveThreadId(id)
  }

  const openNewThread = async () => {
    setError(null)
    setOpening(true)
    try {
      if (savingConfig.current) await savingConfig.current
      const availableAgents = selectableAgents(store.providers, store.accounts, store.catalog)
      const res = await store.command({ action: 'secretary_open', availableAgents })
      if (!res.threadId) throw new Error()
      if (activeThreadId) switchThread(res.threadId)
      else setActiveThreadId(res.threadId)
      if (res.thread) setThread(res.thread)
    } catch (err) {
      setError(err instanceof Error && err.message ? ipcError(err) : t => t('people.newChat') + ' · ' + t('common.failed'))
    } finally {
      setOpening(false)
    }
  }

  useEffect(() => {
    // StrictMode replays effects. Opening an empty inbox must only create one thread.
    if (initAppliedRef.current) return
    initAppliedRef.current = true
    const target = roster.find(r => r.botId === initialMentionBotId)
    if (target) setDisambiguatedBotId(target.botId)
    if (target || initialFile) {
      const prefix = target ? '@' + target.name + ' ' : ''
      setDraft(prefix + (initialFile ? '#' + initialFile.project + ' ' + initialFile.path + '\n' : ''))
    }
    if (!activeThreadId) void openNewThread()
  }, [])

  useEffect(() => {
    if (!activeThreadId) return
    trackerRef.current.selectThread(activeThreadId)
    followHistory.current = true
    setUnread(false)
  }, [activeThreadId])

  // The active summary is replaced on both live updates and snapshot resync.
  useEffect(() => {
    if (!activeThreadId) return
    void loadThread(activeThreadId)
    return () => { loadVersion.current++ }
  }, [activeThreadId, activeThreadSummary, loadThread])

  const activeReply = activeThreadId ? replies.get(activeThreadId) : undefined
  useLayoutEffect(() => {
    // Selecting a tab alone does not mean the latest reply has been displayed.
    if (thread && thread.id === activeThreadId && activeReply?.unread &&
        thread.messages.some(m => m.id === activeReply.id && m.role === 'secretary')) {
      store.markSecretaryReplyRead(thread.id, activeReply.id)
    }
  }, [store, thread, activeThreadId, activeReply])

  const emptyThread = threads.find(t => t.isEmpty && !t.pending)
  const atLimit = !emptyThread && threads.length >= MAX_SECRETARY_THREADS
  const recruitment = thread?.recruitment
  const isThinking = Boolean(sending || activeThreadSummary?.pending)
  const latestMessageId = thread?.messages.at(-1)?.id
  const followLatest = () => {
    const el = historyRef.current
    if (!el || !followHistory.current) return
    // Show the first assignment of a new, tall plan instead of jumping past it to the receipt.
    const plan = el.querySelector<HTMLElement>('.turn[data-pending]:last-child > .dispatch-proposal')
    if (plan && plan.offsetHeight > el.clientHeight) {
      plan.scrollIntoView({ block: 'start' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }
  const showPending = () => {
    const proposal = historyRef.current?.querySelector('[data-pending] .proposal')
    if (!proposal) return
    followHistory.current = false
    proposal.scrollIntoView({ block: 'start' })
  }
  // A jump to an older proposal during the initial load isn't a new delivery.
  useEffect(() => {
    if (latestMessageId && !followHistory.current) setUnread(true)
  }, [latestMessageId])
  useEffect(() => {
    if (thread && pendingTarget.current === thread.id) {
      pendingTarget.current = undefined
      showPending()
    }
    followLatest()
  }, [thread, isThinking, fullscreen])

  useEffect(() => {
    document.querySelector('#tabs .active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeThreadId, threads[0]?.id, fullscreen])

  useEffect(() => {
    if (thread && !sending && !opening) inputRef.current?.focus({ preventScroll: true })
  }, [thread?.id, sending, opening])

  useEffect(() => {
    if (!fullscreen) return
    // Handle Escape before the window shortcut, including when the transcript has no focused control.
    const exitFullscreen = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      if (historyRef.current?.closest('.iipark-backdrop[inert]')) return
      e.preventDefault()
      e.stopPropagation()
      setFullscreen(false)
    }
    document.addEventListener('keydown', exitFullscreen)
    return () => document.removeEventListener('keydown', exitFullscreen)
  }, [fullscreen])

  // Determine Linxi's expressive portrait mood
  const mood: LinxiMood = useMemo(() => {
    if (isThinking) return 'think'
    const pendingCard = [...(thread?.cards ?? [])]
      .reverse()
      .find((c) => c.status === 'pending')
    if (pendingCard?.action.kind === 'hire_proposal') return 'hire'
    if (pendingCard?.action.kind === 'dispatch_plan' || pendingCard?.action.kind === 'meeting_proposal') return 'plan'
    return 'listen'
  }, [isThinking, thread?.cards])

  const latestCardMsgMap = useMemo(
    () => latestCardMessageIds(thread?.messages ?? []),
    [thread?.messages]
  )

  const parsedInput = useMemo(
    () => parseDirect(draft, roster, projects, disambiguatedBotId),
    [draft, roster, projects, disambiguatedBotId]
  )

  const openingBlocked = opening || sending || !!busyCardId
  const busy = openingBlocked || configuring
  const directTarget = parsedInput.kind === 'direct' ? roster.find(r => r.botId === parsedInput.botId) : undefined
  const primaryProject = parsedInput.kind === 'direct'
    ? projects.find(project => project.id === parsedInput.mounts[0]?.projectId)
    : undefined
  const chooseMention = (emp: typeof roster[number]) => {
    const at = inputRef.current?.selectionStart ?? draft.length
    const prefix = draft.slice(0, at).replace(/@[^@\s]*$/, '')
    let body = (prefix + draft.slice(at)).trimStart()
    if (directTarget && body.startsWith(`@${directTarget.name} `)) {
      body = body.slice(directTarget.name.length + 1).trimStart()
    }
    trackerRef.current.reset()
    setDisambiguatedBotId(emp.botId)
    setDraft(`@${emp.name} ${body}`)
    setError(null)
    requestAnimationFrame(() => {
      const input = inputRef.current
      input?.focus()
      input?.setSelectionRange(input.value.length, input.value.length)
    })
  }

  const handleDraftChange = (val: string) => {
    trackerRef.current.reset()
    const selected = roster.find(emp => emp.botId === disambiguatedBotId)
    if (!selected || !val.trimStart().startsWith(`@${selected.name} `)) setDisambiguatedBotId(undefined)
    setError(null)
    setDraft(val)
  }

  const handleThreadModelChange = async (next: AgentModelSelection | null) => {
    if (!activeThreadId || busy) return
    setError(null)
    setConfiguring(true)
    try {
      savingConfig.current = store.command({
        action: 'secretary_thread_config',
        threadId: activeThreadId,
        config: next
      })
      const res = await savingConfig.current
      if (res.thread) {
        loadVersion.current++
        setLoadingThread(false)
        setThread(res.thread)
      } else await loadThread(activeThreadId)
    } catch (err) {
      setError(err instanceof Error && err.message ? ipcError(err) : t => t('providers.model') + ' · ' + t('common.failed'))
    } finally {
      savingConfig.current = null
      setConfiguring(false)
    }
  }

  const fillPrompt = (text: string) => {
    const current = /^\/\S*$/.test(draft) ? '' : draft.trimEnd()
    handleDraftChange(current ? `${current}\n${text}` : text)
    inputRef.current?.focus()
  }

  const submitPrompt = async (text: string, attachments: LocalAttachment[], selection: PromptSelection) => {
    const targetThreadId = activeThreadId
    if ((!text.trim() && !attachments.length) || busy || !targetThreadId || !thread) return false
    if (text.length > 6000) {
      setError(t => t('people.limit'))
      return false
    }
    followHistory.current = true

    const parsed = parseDirect(text, roster, projects, disambiguatedBotId)
    if (parsed.kind === 'choose') {
      setError(t =>
        parsed.people.length
          ? t('people.duplicate')
          : t('main.employeeMissing') + ' · @' + t('providers.employee') + ' ' + t('people.task')
      )
      return false
    }
    if (parsed.kind === 'invalidProject') {
      setError(t => t('people.invalidProject'))
      return false
    }
    if (parsed.kind === 'direct' && !parsed.text.trim() && !attachments.length) {
      setError(t => t('people.addDetails'))
      return false
    }

    if (parsed.kind !== 'direct' && (!effective || !kinds.includes(effective.agentType))) {
      setError(t => t('providers.setup'))
      return false
    }
    setSending(true)
    setError(null)
    try {
      const kind = parsed.kind === 'direct' ? 'direct' : 'chat'
      // An installed but signed-out park default can differ from the selectable fallback.
      // Override just this request in that case, leaving the thread in follow mode.
      const fallback = !threadConfig && !secretary?.config && store.settings &&
        !kinds.includes(store.settings.defaultAgentType) ? effective : null
      const { sent, taskId, clearDraft } = await trackerRef.current.send(
        targetThreadId,
        kind,
        (requestId) =>
          store.command({
            action: 'secretary_send',
            threadId: targetThreadId,
            text: parsed.text,
            attachments,
            ...selection,
            requestId,
            ...(parsed.kind === 'direct'
              ? { direct: { botId: parsed.botId, mounts: parsed.mounts } }
              : fallback ? { config: fallback } : {})
          })
      )
      playIIParkCue('send', soundEnabled)
      await loadThread(targetThreadId)
      if (sent.interruptedTaskIds?.length) {
        onNotify({ get text() { return [tr('people.sent'), tr('common.interrupted'), tr('app.chat')].join(' · ') } })
      } else if (parsed.kind === 'direct' && taskId) {
        const target = roster.find((r) => r.botId === parsed.botId)
        onNotify({ kind: 'dispatch', get text() { return tr('people.sent') + ' · ' + (target?.name ?? parsed.botId) } })
      } else if (sent.errors?.length) {
        setError(commandErrors(sent.errors, sent.errorNotices))
      }
      return clearDraft
    } catch (err) {
      setError(err instanceof Error && err.message ? ipcError(err) : t => t('people.sendError'))
      return false
    } finally {
      setSending(false)
    }
  }

  // ─── Card Draft Helpers ──────────────────────────────────────────────────

  const getPlanDraft = (card: SecretaryCard): DispatchPlanItem[] => {
    if (card.action.kind !== 'dispatch_plan') return []
    return planDrafts[card.id] ?? card.action.items.map((it) => ({
      ...it,
      mounts: it.mounts.map((m) => ({ ...m }))
    }))
  }

  const updatePlanRow = (
    card: SecretaryCard,
    index: number,
    updater: (row: DispatchPlanItem) => DispatchPlanItem
  ) => {
    const base = getPlanDraft(card)
    const next = base.map((item, idx) => (idx === index ? updater(item) : item))
    setPlanDrafts((prev) => ({ ...prev, [card.id]: next }))
  }

  const getHireDraft = (card: SecretaryCard): HireDraft => {
    if (hireDrafts[card.id]) return hireDrafts[card.id]
    if (card.action.kind !== 'hire_proposal') {
      return { name: '', title: '', config: null, permissionMode: DEFAULT_EMPLOYEE_PERMISSION, thenGoal: '', thenMounts: [] }
    }
    const cfg = card.action.config
    return {
      name: card.action.name,
      title: card.action.title,
      config: cfg
        ? {
            agentType: cfg.agentType,
            modelId: cfg.modelId,
            reasoningEffort: cfg.reasoningEffort,
            serviceTier: cfg.serviceTier
          }
        : null,
      permissionMode: cfg?.permissionMode ?? card.action.inheritedPermissionMode ?? DEFAULT_EMPLOYEE_PERMISSION,
      thenGoal: card.action.then?.goal ?? '',
      thenMounts: (card.action.then?.mounts ?? []).map((m) => ({ ...m }))
    }
  }

  const updateHireDraft = (card: SecretaryCard, patch: Partial<HireDraft>) => {
    const base = getHireDraft(card)
    setHireDrafts((prev) => ({ ...prev, [card.id]: { ...base, ...patch } }))
  }

  // ─── Card Confirm / Dismiss Actions ──────────────────────────────────────

  const handleConfirmCard = async (card: SecretaryCard) => {
    if (!activeThreadId || busy) return
    setBusyCardId(card.id)
    setError(null)
    try {
      let edits: Extract<CompanyCommand, { action: 'secretary_confirm' }>['edits']

      if (card.action.kind === 'dispatch_plan') {
        if (!dispatchPlanAllDispatched(card)) {
          const rows = dispatchRows(card, getPlanDraft(card))
          if (rows.some(row => !row.locked && !row.item.goal.trim())) {
            setError(t => t('people.assignment') + ' · ' + t('people.goal') + ' · ' + t('people.required'))
            return
          }
          if (rows.some(row => !row.locked && !roster.some(emp => emp.botId === row.item.botId))) {
            setError(t => t('main.chooseEmployee'))
            return
          }
          edits = {
            items: rows.map((r) => ({
              botId: r.item.botId,
              goal: r.item.goal.trim(),
              mounts: r.item.mounts
            }))
          }
        }
      } else if (card.action.kind === 'hire_proposal') {
        const mode = retryFirstMode(card)
        const hd = getHireDraft(card)
        if (!mode && (!hd.name.trim() || !hd.title.trim())) {
          setError(t => t('people.candidate') + ' · ' + t('people.name') + ' · ' + t('people.title') + ' · ' + t('people.required'))
          return
        }
        if (mode !== 'recover' && card.action.then && !hd.thenGoal.trim()) {
          setError(t => t('people.firstTask') + ' · ' + t('people.goal') + ' · ' + t('people.required'))
          return
        }
        if (mode === 'recover') {
          // Crash recovery: read-only settle without edits
          edits = undefined
        } else if (mode === 'retry') {
          edits = {
            then: {
              goal: hd.thenGoal.trim(),
              mounts: hd.thenMounts
            }
          }
        } else {
          if (hd.config && !kinds.includes(hd.config.agentType)) return setError(t => t('providers.setup'))
          edits = {
            name: hd.name.trim(),
            title: hd.title.trim(),
            ...employeeHireSettings(hd.config, hd.permissionMode),
            ...(card.action.then
              ? { then: { goal: hd.thenGoal.trim(), mounts: hd.thenMounts } }
              : {})
          }
        }
      }

      const res = await store.command({
        action: 'secretary_confirm',
        threadId: activeThreadId,
        cardId: card.id,
        ...(edits ? { edits } : {})
      })

      if (card.action.kind === 'hire_proposal' && card.action.candidate && res.card?.status === 'confirmed' && res.botId) {
        playIIParkCue('hire', soundEnabled)
        onRecruited(res.botId)
        return
      }

      if (card.action.kind === 'direct' && res.card?.status === 'confirmed') {
        if (trackerRef.current.completeCard(activeThreadId, card.id)) {
          drafts.current.delete(activeThreadId)
          setDraft('')
          setDisambiguatedBotId(undefined)
          setComposerVersion(v => v + 1)
        }
      }

      await loadThread(activeThreadId)

      if (res.interruptedTaskIds?.length) {
        const interrupted = res.interruptedTaskIds.length
        onNotify({ get text() {
          return [card.action.kind === 'hire_proposal' && tr('people.hired'), tr('common.interrupted'),
            interrupted.toLocaleString(getLanguage().intlLocale), tr('app.chat')].filter(Boolean).join(' · ')
        } })
        if (res.errors?.length) setError(commandErrors(res.errors, res.errorNotices))
      } else if (res.card?.status === 'confirmed') {
        if (card.action.kind === 'meeting_proposal') {
          const action = card.action
          onNotify({ get text() { return confirmation(action) ?? tr('app.meeting') + ' · ' + tr('campus.inMeeting') + ' · ' + tr('campus.open') } })
          return
        }
        playIIParkCue(card.action.kind === 'hire_proposal' ? 'hire' : 'approve', soundEnabled)
        onNotify(
          card.action.kind === 'hire_proposal'
            ? { get text() { return tr('people.hired') + ' · ' + tr('app.studio') + ' · ' + tr('common.done') } }
            : { kind: 'dispatch', get text() { return tr('people.sent') + ' · ' + tr('providers.employee') + ' · ' + tr('people.record') } }
        )
        if (card.action.kind === 'hire_proposal' && !res.taskIds?.length) onClose()
      } else if (res.errors?.length) {
        setError(commandErrors(res.errors, res.errorNotices))
      }
    } catch (err) {
      if (card.action.kind === 'dispatch_plan') await loadThread(activeThreadId)
      setError(err instanceof Error && err.message ? ipcError(err) : t => t('people.confirm') + ' · ' + t('common.failed'))
    } finally {
      setBusyCardId(null)
    }
  }

  const handleDismissCard = async (card: SecretaryCard) => {
    if (!activeThreadId || busy) return
    setBusyCardId(card.id)
    setError(null)
    try {
      await store.command({
        action: 'secretary_dismiss',
        threadId: activeThreadId,
        cardId: card.id
      })
      if (card.action.kind === 'hire_proposal' && card.action.candidate) onClose()
      else await loadThread(activeThreadId)
    } catch (err) {
      if (card.action.kind === 'dispatch_plan') await loadThread(activeThreadId)
      setError(err instanceof Error && err.message ? ipcError(err) : t => t('common.cancel') + ' · ' + t('common.failed'))
    } finally {
      setBusyCardId(null)
    }
  }

  const updateInterview = async (action: 'recruit_next' | 'recruit_stop', fields?: EditionFields['Recruitment']) => {
    if (!activeThreadId || !recruitment || busy) return
    setSending(true)
    setError(null)
    try {
      if (action === 'recruit_stop') {
        await store.command({ action, threadId: activeThreadId })
        onClose()
      } else {
        const cardId = recruitment.stage === 'ready' ? recruitment.cardId : undefined
        await store.command({ action, threadId: activeThreadId, cardId, ...fields })
        onInterview(activeThreadId)
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? ipcError(err) : t => t('people.hireFailed'))
    } finally {
      setSending(false)
    }
  }

  const handleArchiveThread = async (threadId: string) => {
    setOpening(true)
    setError(null)
    try {
      await store.command({ action: 'secretary_archive', threadId })
      if (threadId === activeThreadId) {
        const index = threads.findIndex(t => t.id === threadId)
        const neighbor = threads[index + 1] ?? threads[index - 1]
        if (neighbor) switchThread(neighbor.id)
        else {
          setActiveThreadId(null)
          setThread(null)
          setDraft('')
          setDisambiguatedBotId(undefined)
          await openNewThread()
        }
      }
      drafts.current.delete(threadId)
    } catch (err) {
      setError(err instanceof Error && err.message ? ipcError(err) : t => t('people.delete') + ' · ' + t('app.chat') + ' · ' + t('common.failed'))
    } finally {
      setOpening(false)
    }
  }

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id
  const activeTaskCountFor = (botId: string) =>
    tasks.filter((t) => t.botId === botId && !isDeliveryState(t.state)).length

  const renderMountEditor = (
    mounts: readonly DispatchMountSpec[],
    locked: boolean,
    onChangeMounts: (next: DispatchMountSpec[]) => void
  ) => {
    const selectedIds = mounts.map((m) => m.projectId)
    const availableToAdd = projects.filter((p) => !selectedIds.includes(p.id))
    return (
      <div className="proposal-mounts">
        {mounts.map((m) => (
          <span
            key={m.projectId}
            className={`iipark-project-chip ${m.access === 'write' ? 'is-write' : 'is-read'}`}
          >
            <span>#{projectName(m.projectId)}</span>
            {locked ? (
              <span>· {m.access === 'write' ? tr('people.write') : tr('people.read')}</span>
            ) : (
              <>
                <button
                  type="button"
                  className="ghost mount-access"
                  aria-label={`${projectName(m.projectId)} · ${m.access === 'write' ? tr('people.write') : tr('people.read')} · ${tr('people.edit')}`}
                  title={tr('people.edit') + ' · ' + tr('people.read') + ' · ' + tr('people.write')}
                  onClick={() => onChangeMounts(toggleMount(mounts, m.projectId))}
                >
                  {m.access === 'write' ? tr('people.write') : tr('people.read')}
                </button>
                <button
                  type="button"
                  className="ghost"
                  aria-label={tr('common.remove') + ' · ' + projectName(m.projectId)}
                  onClick={() =>
                    onChangeMounts(
                      selectMounts(
                        mounts,
                        selectedIds.filter((id) => id !== m.projectId)
                      )
                    )
                  }
                >
                  <X size={16} aria-hidden />
                </button>
              </>
            )}
          </span>
        ))}
        {!locked && availableToAdd.length > 0 && (
          <IIParkSelect
            aria-label={tr('people.attach')}
            placeholder={tr('people.attach')}
            value=""
            options={availableToAdd.map(p => ({ value: p.id, label: `#${p.name}` }))}
            onChange={value => onChangeMounts(selectMounts(mounts, [...selectedIds, value], 'write'))}
          />
        )}
      </div>
    )
  }

  const renderCard = (card: SecretaryCard) => {
    const isBusy = busyCardId === card.id
    const recovery = dispatchRecovery(card)

    if (card.action.kind === 'meeting_proposal') {
      const action = card.action
      const id = card.result?.meetingId
      const info = proposalInfo(action, id, hud, extras, isBusy)
      const progress = isThinking && thread?.messages.at(-1)?.cardId === card.id && info?.progress
      const meeting = !info ? hud?.meetings.find(m => m.id === id) : undefined
      const archived = meeting ? meeting.archived : !!id && !!hud
      return <div className="proposal meeting-proposal">
        <h3>{info?.icon ?? <IIParkIcon name="meeting" />}<AgentText text={action.topic} inline /></h3>
        {info?.subtitle}
        <AgentText text={action.reason} />
        {action.agenda && <div className="proposal-field"><small>{info?.agenda ?? tr('people.agenda')}</small><AgentText text={action.agenda} /></div>}
        <div className="meeting-chips">
          {info?.chip}
          {action.participantIds.map(pid => {
            const p = pid === secretary?.id ? secretary : hud?.roster.find(r => r.botId === pid)
            return <span className="iipark-badge" key={pid}>
              <PixelAvatar avatar={p?.avatar} size={24} />{p?.name ?? pid}{pid === secretary?.id && info?.facilitator}
            </span>
          })}
          {action.projectIds.map(pid => <span key={pid} className="iipark-project-chip">
            #{projects.find(p => p.id === pid)?.name ?? pid}
          </span>)}
        </div>
        {action.openingPrompt && <div className="proposal-field"><small>{tr('people.opening')}</small><AgentText text={action.openingPrompt} /></div>}
        <div className="proposal-footer">
          {card.status === 'pending' && progress ? progress : card.status === 'pending' ? <>
            <button type="button" className="small ghost" disabled={busy} onClick={() => void handleDismissCard(card)}>{tr('common.cancel')}</button>
            <button type="button" className="small primary" disabled={busy} onClick={() => void handleConfirmCard(card)}>
              <IIParkIcon name="check" />{info?.confirm ?? (isBusy ? tr('people.processing') : tr('campus.meetingStart'))}
            </button>
          </> : card.status === 'confirmed' && id ?
            <button type="button" className="small accent" disabled={busy} onClick={() => {
              if (info) {
                onClose()
                info.open(id)
              } else onNavigateMeeting(id)
            }}>
              {info?.label ?? (archived ? tr('people.archived') + ' · ' + tr('people.record') : meeting?.status === 'concluded' ? tr('campus.ended') + ' · ' + tr('people.record') : tr('campus.inMeeting') + ' · ' + tr('campus.open'))}<ArrowRight size={14} />
            </button> : <small>{card.status === 'dismissed' ? tr('common.cancelled') : tr('people.expired')}</small>}
        </div>
      </div>
    }

    // 1. Direct dispatch card
    if (card.action.kind === 'direct') {
      const directAction = card.action
      const target = roster.find((r) => r.botId === directAction.botId)
      if (card.status === 'confirmed') return null
      if (recovery === 'retryDispatch') {
        return (
          <section className="proposal">
            <h3>
              {tr('campus.dispatch') + ' · ' + tr('common.interrupted')} · {target?.name ?? directAction.botId}
            </h3>
            <AgentText text={directAction.goal} />
            {card.result?.errors?.[0] && (
              <small className="danger">{tr('common.failed') + ' · ' + tr('people.reason')} · {commandError(locale, card.result.errors[0], card.result.errorNotices?.[0])}</small>
            )}
            <div className="proposal-footer">
              <button
                type="button"
                className="small"
                disabled={busy}
                onClick={() => void handleDismissCard(card)}
              >
                {tr('common.cancel')}
              </button>
              <button
                type="button"
                className="small primary"
                disabled={busy}
                onClick={() => void handleConfirmCard(card)}
              >
                <IIParkIcon name="refresh" />
                {isBusy ? tr('people.processing') : tr('common.retry') + ' · ' + tr('campus.dispatch')}
              </button>
            </div>
          </section>
        )
      }
      return null
    }

    // 2. Dispatch plan card
    if (card.action.kind === 'dispatch_plan') {
      const isPending = card.status === 'pending'
      const rows = dispatchRows(card, isPending ? getPlanDraft(card) : card.action.items)
      const allLocked = dispatchPlanAllDispatched(card)
      const created = rows.filter(row => row.locked).length
      const interrupted = new Set(tasks.filter(t => t.state === 'interrupted').map(t => t.taskId))
      const interruptedCount = card.result?.taskIds.filter(id => interrupted.has(id)).length ?? 0

      const assignments = (
        <div className="dispatch-assignments">
          {rows.map((row, idx) => {
            const locked = !isPending || row.locked || allLocked
            const emp = roster.find(r => r.botId === row.item.botId)
            const stopped = interrupted.has(card.result?.items?.[idx]?.taskId ?? '')
            const loadCount = activeTaskCountFor(row.item.botId)
            const update = (patch: Partial<DispatchPlanItem>) =>
              updatePlanRow(card, idx, prev => ({ ...prev, ...patch }))

            return (
              <div key={idx} className="proposal-assignment">
                <div className="dispatch-owner">
                  <PixelAvatar avatar={emp?.avatar} size={34} />
                  {locked ? (
                    <strong>{emp?.name ?? row.item.botId} <small>{emp?.title}</small></strong>
                  ) : (
                    <IIParkSelect
                      aria-label={tr('main.chooseEmployee')}
                      value={row.item.botId}
                      placeholder={tr('main.chooseEmployee')}
                      options={roster.map(r => ({
                        value: r.botId,
                        label: `${r.name} · ${r.title}`,
                        content: <><b>{r.name}</b> · {r.title}</>
                      }))}
                      showSelectedContent
                      listClassName="dispatch-options"
                      onChange={botId => update({ botId })}
                    />
                  )}
                  {row.locked ? (
                    <small className={stopped ? 'session-error' : 'session-done'}>{stopped ? tr('common.interrupted') : tr('people.created')}</small>
                  ) : isPending ? (
                    <span className="allocation">
                      {tr('people.task')} {n(loadCount)} <ArrowRight size={13} aria-hidden /> {n(loadCount + 1)}
                    </span>
                  ) : null}
                </div>
                {locked ? (
                  <AgentText text={row.item.goal} />
                ) : (
                  <textarea
                    aria-label={tr('people.assignment') + ' ' + n(idx + 1) + ' · ' + tr('people.goal')}
                    value={row.item.goal}
                    onChange={e => update({ goal: e.target.value })}
                  />
                )}
                {row.item.reason && (
                  <div className="dispatch-detail">
                    <small>{tr('people.reason')}</small><AgentText text={row.item.reason} />
                  </div>
                )}
                {(row.item.mounts.length > 0 || (!locked && projects.length > 0)) && (
                  <div className="dispatch-detail">
                    <small>{tr('people.project') + ' · ' + tr('providers.access')}</small>
                    {renderMountEditor(row.item.mounts, locked, mounts => update({ mounts }))}
                  </div>
                )}
                {row.error && <small className="session-error">{tr('campus.dispatch') + ' · ' + tr('common.failed')} · {commandError(locale, row.error, card.result?.items?.[idx]?.mainNotice)}</small>}
              </div>
            )
          })}
        </div>
      )

      if (card.status === 'dismissed' || card.status === 'invalid') {
        return (
          <details className="proposal dispatch-proposal dispatch-closed">
            <summary>
              {tr('people.assignment')} · {n(rows.length)}
              <span>{card.status === 'dismissed' ? tr('common.cancelled') : tr('people.expired')}</span>
            </summary>
            {assignments}
          </details>
        )
      }

      return (
        <section className="proposal dispatch-proposal">
          <div className="section-head">
            <h3>
              <IIParkIcon name="tasks" />{isPending ? tr('people.assignment') + ' · ' + tr('common.pending') : tr('people.assignment')}
              <small>{tr('people.task')} · {n(rows.length)}</small>
            </h3>
            {isPending && created > 0 && <small><bdi dir="ltr">{n(created)} / {n(rows.length)}</bdi> · {tr('people.created')}</small>}
            {card.status === 'confirmed' && (interruptedCount
              ? <span className="iipark-badge session-error">{n(interruptedCount)} · {tr('common.interrupted')}</span>
              : <span className="iipark-badge session-done">{tr('people.sent') + ' · ' + tr('providers.employee')}</span>)}
          </div>
          {isPending && card.materials && <small>{tr('people.materials')}</small>}
          {assignments}
          {isPending && (
            <div className="proposal-footer">
              {allLocked ? (
                <button
                  type="button"
                  className="primary"
                  disabled={busy || loadingThread}
                  onClick={() => void handleConfirmCard(card)}
                >
                  <IIParkIcon name="check" />
                  {isBusy ? tr('people.processing') : tr('app.sync') + ' · ' + tr('campus.dispatch')}
                </button>
              ) : (
                <>
                  {!card.result && <small>{tr('people.cancelPlan')}</small>}
                  <button
                    type="button"
                    className="dismiss"
                    disabled={busy || loadingThread}
                    onClick={() => void handleDismissCard(card)}
                  >
                    {tr('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || loadingThread}
                    onClick={() => void handleConfirmCard(card)}
                  >
                    <IIParkIcon name="check" />
                    {isBusy
                      ? tr('people.processing')
                      : rows.some((r) => r.locked)
                        ? tr('people.retryUnsent')
                        : tr('campus.dispatch') + ' · ' + n(rows.length)}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      )
    }

    if (card.action.kind === 'hire_proposal' && card.action.candidate) {
      const { avatar, name, title, reason, candidate, purpose, soulSeed } = card.action
      return <section className="proposal shortlist">
        <div className="candidate">
          <PixelAvatar avatar={avatar} full size={80} ariaLabel={name} />
          <div>
            <strong className="candidate-name">{name}</strong><small>{title}</small>
            <p>“{candidate.introduction}”</p>
          </div>
        </div>
        <p>{reason}</p>
        <details className="proposal-rules">
          <summary>{tr('people.profile')}</summary>
          <div className="proposal-field">
            <small>{personaLabel(candidate.persona)}</small>
            <p>{candidate.persona.personality}</p>
            <small>{tr('people.purpose')}</small><p>{purpose}</p>
            <small>{tr('people.soul')}</small><p>{soulSeed.map(s => s.text).join(' · ')}</p>
          </div>
        </details>
        {card.status === 'pending' ? <div className="proposal-footer">
          <button type="button" className="small ghost" disabled={busy} onClick={() => void handleDismissCard(card)}>{tr('people.endHire')}</button>
          <button type="button" className="small" disabled={busy} onClick={() => void updateInterview('recruit_next')}><RefreshCw size={14} />{tr('people.another')}</button>
          <button type="button" className="small primary" disabled={busy} onClick={() => void handleConfirmCard(card)}>
            <IIParkIcon name="check" />{tr('people.hire')}
          </button>
        </div> : <small>{card.status === 'confirmed' ? tr('people.hired') : tr('campus.ended')}</small>}
      </section>
    }

    // 3. Hire proposal card
    const hireMode = retryFirstMode(card)
    const isPending = card.status === 'pending'
    const hd = getHireDraft(card)
    const profileReadOnly = !isPending || hireMode === 'recover' || hireMode === 'retry'
    const thenReadOnly = !isPending || hireMode === 'recover'

    return (
      <section className="proposal hiring">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <h3>
            {hireMode === 'recover'
              ? tr('people.hired') + ' · ' + tr('app.sync') + ' · ' + tr('people.firstTask')
              : hireMode === 'retry'
                ? tr('people.hired') + ' · ' + tr('common.retry') + ' · ' + tr('people.firstTask')
                : tr('app.hiring') + ' · ' + tr('people.firstTask')}
          </h3>
          {card.status === 'confirmed' && <span className="iipark-badge mint">{tr('people.hired')}</span>}
          {card.status === 'dismissed' && <span className="iipark-badge">{tr('common.cancelled')}</span>}
          {card.status === 'invalid' && <span className="iipark-badge danger">{tr('people.expired')}</span>}
        </div>

        <div className="candidate" style={{ alignItems: 'flex-start' }}>
          <PixelAvatar avatar={card.action.avatar} size={50} />
          <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 6 }}>
            {profileReadOnly ? (
              <div>
                <strong className="candidate-name">{card.action.name}</strong>
                <small>{card.action.title}</small>
                {card.result?.botId && (
                  <span className="iipark-badge mint" style={{ marginInlineStart: 8 }}>
                    {tr('people.hired')}
                  </span>
                )}
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <input
                  dir="auto" aria-label={tr('people.candidate') + ' · ' + tr('people.name')}
                  value={hd.name}
                  onChange={(e) => updateHireDraft(card, { name: e.target.value })}
                  maxLength={24}
                  style={{ padding: '5px 8px', fontSize: 13 }}
                />
                <input
                  dir="auto" aria-label={tr('people.candidate') + ' · ' + tr('people.title')}
                  value={hd.title}
                  onChange={(e) => updateHireDraft(card, { title: e.target.value })}
                  maxLength={24}
                  style={{ padding: '5px 8px', fontSize: 13 }}
                />
              </div>
            )}
            <div className="proposal-field"><small>{tr('people.purpose')}</small><AgentText text={card.action.purpose} /></div>
            <div className="proposal-field"><small>{tr('app.hiring') + ' · ' + tr('people.reason')}</small><AgentText text={card.action.reason} /></div>
            {!profileReadOnly && (
              <div className="hire-model">
                <ModelPicker
                  compact
                  allowInherit
                  disabled={busy}
                  inheritLabel={tr('providers.follow') + ' · ' + tr('app.campus') + ' · ' + tr('common.default')}
                  value={hd.config}
                  onChange={(cfg) => updateHireDraft(card, { config: cfg })}
                />
                <PermissionPicker aria-label={tr('people.candidate') + ' · ' + tr('providers.access')} value={hd.permissionMode} disabled={busy}
                  onChange={permissionMode => updateHireDraft(card, { permissionMode })} />
              </div>
            )}
          </div>
        </div>

        {card.action.soulSeed.length > 0 && (
          <details className="proposal-rules">
            <summary>SOUL.md · {tr('people.soul')}</summary>
            <AgentText text={card.action.soulSeed.map(rule => rule.text).join('\n')} />
          </details>
        )}

        {card.action.then && (
          <div
            style={{
              display: 'grid',
              gap: 6,
              padding: '9px 11px',
              borderRadius: 9,
              background: '#1a2538',
              border: '1px solid #594b45'
            }}
          >
            <small className="gold">{tr('people.firstTask')}</small>
            {isPending && card.materials && <small>{tr('people.firstTask') + ' · ' + tr('people.materials')}</small>}
            {thenReadOnly ? (
              <AgentText text={card.action.then.goal} />
            ) : (
              <textarea
                rows={2}
                aria-label={tr('people.firstTask') + ' · ' + tr('people.goal')}
                value={hd.thenGoal}
                onChange={(e) => updateHireDraft(card, { thenGoal: e.target.value })}
                style={{ fontSize: 13, padding: '6px 9px' }}
              />
            )}
            {renderMountEditor(
              thenReadOnly ? card.action.then.mounts : hd.thenMounts,
              thenReadOnly,
              (nextMounts) => updateHireDraft(card, { thenMounts: nextMounts })
            )}
            {card.result?.errors?.[0] && (
              <div style={{ fontSize: 12, color: '#ffa497' }}>{tr('people.firstTask') + ' · ' + tr('common.failed')} · {commandError(locale, card.result.errors[0], card.result.errorNotices?.[0])}</div>
            )}
          </div>
        )}

        {isPending && (
          <div className="proposal-footer">
            {hireMode === 'recover' ? (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void handleConfirmCard(card)}
              >
                <IIParkIcon name="refresh" />
                {isBusy ? tr('people.processing') : tr('app.sync') + ' · ' + tr('campus.dispatch') + ' · ' + tr('people.firstTask')}
              </button>
            ) : hireMode === 'retry' ? (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void handleConfirmCard(card)}
              >
                <IIParkIcon name="refresh" />
                {isBusy ? tr('people.processing') : tr('common.retry') + ' · ' + tr('people.firstTask')}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="small"
                  disabled={busy}
                  onClick={() => void handleDismissCard(card)}
                >
                  {tr('campus.later')}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void handleConfirmCard(card)}
                >
                  <IIParkIcon name="check" />
                  {isBusy
                    ? tr('people.processing')
                    : card.action.then
                      ? tr('people.hire') + ' · ' + tr('campus.dispatch') + ' · ' + tr('people.firstTask')
                      : tr('people.hire')}
                </button>
              </>
            )}
          </div>
        )}
      </section>
    )
  }

  const cardById = useMemo(
    () => new Map((thread?.cards ?? []).map((c) => [c.id, c])),
    [thread?.cards]
  )

  // Orphan cards not attached to any message (defensive rendering)
  const orphanCards = useMemo(() => {
    if (!thread) return []
    return thread.cards.filter((c) => !latestCardMsgMap.has(c.id))
  }, [thread, latestCardMsgMap])

  // Cards survive partial dispatch and retries. A task gets one update under its own receipt.
  const taskCards = new Map<string, string[]>()
  const linked = new Set<string>()
  for (const card of thread?.cards ?? []) {
    const ids = new Set(card.result?.taskIds)
    for (const item of card.result?.items ?? []) {
      if (item.status === 'dispatched' && item.taskId) ids.add(item.taskId)
    }
    taskCards.set(card.id, [...ids].filter(id => !linked.has(id)))
    ids.forEach(id => linked.add(id))
  }
  const renderTask = (taskId: string) =>
    <TaskProgress key={taskId} taskId={taskId} onFollow={onNavigateStudio} onUpdate={followLatest} />
  const renderDispatch = (card: SecretaryCard) => <>
    {renderCard(card)}
    {taskCards.get(card.id)?.map(renderTask)}
  </>

  return (
    <DialogLayer
      className={fullscreen ? 'iipark-backdrop' : 'iipark-backdrop is-secretary'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        id="secretary"
        className={fullscreen ? 'iipark-secretary is-fullscreen' : 'iipark-secretary'}
        role="dialog"
        aria-modal="true"
        aria-label={`${secretary?.name ?? '林汐'} · ${secretary?.title ?? tr('app.secretary')}`}
      >
        <div className="stage">
          <div className="art">
            <LinxiPortrait avatar={preview(extras) ?? secretary?.avatar} mood={mood}
              ariaLabel={secretary?.name && secretary.name + ' · ' + tr('campus.portrait')} />
            <div className="signature">
              <strong>{secretary?.name ?? '林汐'}</strong>
              <span>{secretary?.title ?? tr('app.secretary')}</span>
            </div>
          </div>

          <div className="conversation">
            <div className="tabbar">
              <nav id="tabs" aria-label={tr('app.secretary') + ' · ' + tr('app.chat')} onWheel={e => {
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += getLanguage().dir === 'rtl' ? -e.deltaY : e.deltaY
              }}>
                {threads.map((t, idx) => {
                  const isActive = t.id === activeThreadId
                  const title = secretaryTitle(t, tr)
                  const hasUnread = !isActive && replies.get(t.id)?.unread
                  const lastBlank = threads.length === 1 && t.isEmpty
                  return (
                    <div key={t.id} className={isActive ? 'thread-tab active' : 'thread-tab'}>
                      <button
                        type="button"
                        aria-pressed={isActive}
                        title={hasUnread ? title + ' · ' + tr('campus.unread') : title}
                        disabled={busy}
                        onClick={() => {
                          if (isActive && t.openCards) return showPending()
                          pendingTarget.current = t.openCards && !hasUnread ? t.id : undefined
                          switchThread(t.id)
                        }}
                      >
                        <code>{(idx + 1).toLocaleString(intlLocale, { minimumIntegerDigits: 2 })}</code>
                        <span dir="auto">{title}</span>
                        {hasUnread && <i className="unread-dot" role="img" aria-label={tr('campus.unread')} />}
                        {t.pending && <i className="dots" aria-label={tr('people.processing')} />}
                        {(t.openCards > 0 || t.recruitment?.stage === 'ready') &&
                          <small className="session-attention">{t.openCards > 1 ? n(t.openCards) + ' · ' : ''}{tr('common.pending')}</small>}
                        {t.recruitment?.stage === 'failed' && <small className="session-error">{tr('app.incomplete')}</small>}
                      </button>
                      <button
                        type="button"
                        className="delete-thread"
                        title={t.pending ? tr('people.replying') + ' · ' + tr('people.delete') + ' · ' + tr('common.unavailable') : lastBlank ? tr('people.empty') : tr('people.delete') + ' · ' + title}
                        aria-label={tr('people.delete') + ' · ' + title}
                        disabled={busy || t.pending || lastBlank}
                        onClick={() => void handleArchiveThread(t.id)}
                      >
                        <IIParkIcon name="trash" />
                      </button>
                    </div>
                  )
                })}
              </nav>
              <button
                type="button"
                data-act="new"
                title={atLimit ? tr('main.threadLimit', { value: n(MAX_SECRETARY_THREADS) }) + ' · ' + tr('people.delete') : tr('people.newChat')}
                disabled={openingBlocked || activeThreadSummary?.isEmpty || atLimit}
                onClick={() => void openNewThread()}
              >
                <IIParkIcon name="plus" /> {atLimit ? tr('main.threadLimit', { value: n(MAX_SECRETARY_THREADS) }) : tr('people.newChat')}
              </button>
              <button
                type="button"
                className="ghost small"
                title={(secretary?.name ?? '林汐') + ' · SOUL.md · ' + tr('people.memory')}
                onClick={() => onOpenNotebook('secretary')}
              >
                <IIParkIcon name="book" />
              </button>
              <button
                type="button"
                className="ghost icon-btn toggle-fullscreen"
                aria-label={fullscreen ? tr('people.exitFull') : tr('people.fullscreen')}
                title={fullscreen ? tr('people.exitFull') : tr('people.fullscreen')}
                onClick={() => setFullscreen(value => !value)}
              >
                {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
              <button
                type="button"
                className="close"
                aria-label={tr('common.close')}
                onClick={onClose}
              >
                <X size={16} aria-hidden />
              </button>
            </div>

            <div id="history" ref={historyRef} inert={!!busyCardId} aria-live="polite"
              onLoadCapture={followLatest}
              onScroll={({ currentTarget: el }) => {
                followHistory.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
                if (followHistory.current) setUnread(false)
              }}>
              {(loadingThread || opening) && !thread ? (
                <div className="speech">
                  <strong>{secretary?.name ?? '林汐'}</strong>
                  <p>
                    {tr('common.loading')}<span className="dots"> ···</span>
                  </p>
                </div>
              ) : !thread && loadError ? null : !thread?.messages.length ? (
                <div className="speech">
                  <strong>{secretary?.name ?? '林汐'}</strong>
                  <p>
                    {secretaryGreeting(secretary)}
                    {roster.length > 0 && <><br />{tr('people.direct')} · <code dir="ltr">{directFormat}</code></>}
                  </p>
                </div>
              ) : (
                thread.messages.map((msg) => {
                  const failure = dispatchFailureText(msg, tr, locale)
                  const shouldShowCard =
                    msg.cardId !== undefined && latestCardMsgMap.get(msg.cardId) === msg.id
                  const card = shouldShowCard && msg.cardId ? cardById.get(msg.cardId) : undefined

                  return (
                    <div key={msg.id} className="turn" data-pending={card?.status === 'pending' || undefined}>
                      {msg.role === 'boss' ? (
                        <div className="boss-line">
                          <small>{tr('campus.boss')}</small>
                          <div className="secretary-owner-message">
                            {msg.text && <div className="secretary-owner-text"><AgentText text={msg.text} /></div>}
                            <ChatReferences selection={msg} />
                            <ChatImages attachments={msg.attachments} />
                          </div>
                        </div>
                      ) : msg.role === 'secretary' ? (
                        <div className="speech">
                          <strong>{secretary?.name ?? '林汐'}</strong>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            {failure ? <div style={{ whiteSpace: 'pre-wrap' }}>{failure}</div> : msg.text && <AgentText text={msg.text} />}
                            {msg.response && <WorkBlocks blocks={msg.response.blocks} sessionId={msg.response.id} />}
                            {msg.questions && msg.questions.length > 0 && (
                              <div className="proposal-questions" role="group" aria-label={tr('common.pending')}>
                                {msg.questions.map((q, qi) => (
                                  <button
                                    key={qi}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => fillPrompt(q)}
                                  >
                                    <span className="num">{qi + 1}</span>
                                    <AgentText text={q} inline />
                                    <ArrowRight size={14} />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div
                          style={{
                            padding: '7px 11px',
                            borderRadius: 8,
                            background: '#2b2433',
                            border: '1px solid #765c4a',
                            color: '#ffd18a',
                            fontSize: 12,
                            whiteSpace: 'pre-wrap',
                            margin: '8px 0'
                          }}
                        >
                          {failure ?? (msg.role === 'system' ? displaySecretaryNotice(locale, msg) : msg.text)}
                        </div>
                      )}
                      {card && renderDispatch(card)}
                    </div>
                  )
                })
              )}

              {orphanCards.map((c) => (
                <div key={c.id} className="turn" data-pending={c.status === 'pending' || undefined}>
                  {renderDispatch(c)}
                </div>
              ))}

              {[...new Set(thread?.linkedTaskIds)].filter(id => !linked.has(id)).map(renderTask)}
              {isThinking && (
                <div className="turn">
                  <div className="speech">
                    <strong>{secretary?.name ?? '林汐'}</strong>
                    <p role="status">
                      {sending ? tr('people.processing') : recruitment?.stage === 'interviewing' ? tr('campus.interview') : tr('people.replying')}<span className="dots"> ···</span>
                    </p>
                  </div>
                </div>
              )}
            </div>

            {unread && (
              <button className="small accent secretary-unread" type="button" onClick={() => {
                followHistory.current = true
                setUnread(false)
                followLatest()
              }}>
                <ArrowDown size={14} />{tr('people.newMessages')}
              </button>
            )}
            {(loadError || error) && (
              <div className="inline-error" role="alert">
                {loadError || error}
                {!thread && activeThreadId && (
                  <button className="small" disabled={loadingThread} onClick={() => {
                    setError(null)
                    void loadThread(activeThreadId)
                  }}>{tr('common.retry')}</button>
                )}
              </div>
            )}

            {recruitment?.stage === 'ready' ? (
              <InterviewActions secretary={secretary?.name} busy={busy} draft={draft} setDraft={setDraft}
                submit={fields => void updateInterview('recruit_next', fields)} />
            ) : recruitment ? (
              <div className="proposal-footer">
                <button type="button" disabled={busy} onClick={() => void updateInterview('recruit_stop')}>{tr('people.endHire')}</button>
                {recruitment.stage === 'failed'
                  ? <button type="button" disabled={busy} className="primary" onClick={() => void updateInterview('recruit_next')}><RefreshCw size={14} />{tr('common.retry') + ' · ' + tr('campus.interview')}</button>
                  : <button type="button" disabled={busy} className="primary" onClick={() => activeThreadId && onInterview(activeThreadId)}><Eye size={14} />{tr('people.viewInterview')}</button>}
              </div>
            ) : <>
            {/* Disambiguation picker for duplicate employee names in @mention */}
            {parsedInput.kind === 'choose' && parsedInput.people.length > 1 && (
              <div className="suggestions">
                <small style={{ marginInlineEnd: 4 }}>{tr('people.duplicate')} · </small>
                {parsedInput.people.map((p) => (
                  <button
                    key={p.botId}
                    type="button"
                    className="accent"
                    onClick={() => {
                      setDisambiguatedBotId(p.botId)
                      setError(null)
                      inputRef.current?.focus()
                    }}
                  >
                    @{p.name} ({p.botId.slice(-4)})
                  </button>
                ))}
              </div>
            )}

            {thread && !thread.messages.length && !thread.cards.length && !draft && (
              <div className="suggestions quick-prompts">
                {DEFAULT_SUGGESTIONS.map(({ name, icon: Icon, label, makeDraft }) => (
                  <button key={name} type="button" disabled={busy} title={label}
                    onClick={() => fillPrompt(makeDraft())}>
                    <Icon size={14} />{label}
                  </button>
                ))}
              </div>
            )}

            <div className="thread-model">
              <ModelPicker
                compact
                allowInherit
                availableOnly
                disabled={busy || !thread}
                inheritLabel={secretary?.config ? tr('providers.follow') + ' · ' + tr('app.secretary') + ' · ' + tr('common.default') : tr('providers.follow') + ' · ' + tr('app.campus') + ' · ' + tr('common.default')}
                value={threadConfig}
                fallback={inherited ?? undefined}
                onReselect={() => void handleThreadModelChange(threadConfig)}
                onChange={(next) => void handleThreadModelChange(next)}
              />
              {!kinds.length ? (
                <button type="button" className="small ghost engine-settings" onClick={onSettings}>
                  {tr('providers.engine') + ' · ' + tr('common.unavailable') + ' · ' + tr('common.settings')} <ArrowRight size={14} />
                </button>
              ) : !threadConfig && (
                <small title={effectiveModelHint} aria-live="polite">
                  {tr('common.enabled')} · {effectiveModelHint}
                </small>
              )}
              {parsedInput.kind === 'direct' && (
                <span className="iipark-badge mint">
                  {tr('people.direct')} <ArrowRight size={14} aria-hidden /> {roster.find(r => r.botId === parsedInput.botId)?.name}
                  {parsedInput.mounts.length > 0
                    ? ` · ${parsedInput.mounts.map(m => `#${projectName(m.projectId)}`).join(' ')}`
                    : ''}
                </span>
              )}
            </div>

            <div className="prompt-wrap">
              <ChatComposer
                key={`${activeThreadId}:${composerVersion}`}
                memory={activeThreadId ? drafts.current.get(activeThreadId) : undefined}
                agentType={directTarget?.config?.agentType ?? directTarget?.agentType ?? effective?.agentType}
                workspacePath={primaryProject?.folderPath ?? undefined}
                people={roster.map(emp => ({
                  id: emp.botId,
                  label: emp.name,
                  description: emp.title + ' · ' + tr('people.task') + ' ' + n(activeTaskCountFor(emp.botId)),
                  insert: `@${emp.name}`,
                  choose: () => chooseMention(emp)
                }))}
                usage={effective && thread?.context?.agentType === effective.agentType ? thread.context.usage : null}
                inputRef={inputRef}
                label={tr('people.ask', { name: secretary?.name ?? '林汐' })}
                value={draft}
                maxLength={6000}
                onChange={handleDraftChange}
                onSend={submitPrompt}
                onAttachmentsChange={() => trackerRef.current.reset()}
                disabled={busy || !thread}
                placeholder={tr('people.ask', { name: secretary?.name ?? '林汐' }) + ' · ' + directFormat + '…'}
                commands={DEFAULT_SUGGESTIONS.map(({ name, label, makeDraft }) => ({
                  name, label, run: () => fillPrompt(makeDraft())
                }))}
              />
            </div>
            </>}
          </div>
        </div>
      </div>
    </DialogLayer>
  )
}
