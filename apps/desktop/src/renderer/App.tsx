import { t, useLanguage, subscribeLanguage } from './state/i18n.js'
import type { Translate } from '../shared/i18n.js'
import { FolderOpen, MessageCircle, MessagesSquare, UserRoundPlus } from 'lucide-react'
import { OfficeQueue } from './components/OfficeQueue.js'
import { BossAccountEntry, BossAccountPanel, BossAccountProvider } from './components/editionBossAccount.js'
import { useBossChats } from './state/bossChats.js'
import { shortcutActions } from '../shared/shortcuts.js'
import { shortcutFromEvent, useShortcuts } from './state/shortcuts.js'
import { useCampusEdition } from './editionCampus.js'
import { pendingMeeting } from './state/editionEvents.js'
import './styles/edition.css'
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MEETING_ROOM_ID, type EscalationItem } from '../shared/company.js'
import { LIBRARY_ID } from '../shared/campusLayout.js'
import { CampusCanvas, type CampusCanvasHandle } from './campus/CampusCanvas.js'
import type { AgentKind } from '../shared/types.js'
import type { ArrivalSequence } from './campus/arrivals.js'
import { CampusEnvironmentProvider } from './campus/environment.js'
import { brandLogo, engineLabel, IIParkIcon } from './campus/pixels.js'
import { useCampusQuotas } from './components/PowerStation.js'
import { SecretaryPicker } from './components/SecretaryPicker.js'
import { CampusGuide } from './components/CampusGuide.js'
import { HireModal } from './components/HireModal.js'
import { EmployeeChatModal } from './components/EmployeeChatModal.js'
import { SecretaryReminders, SoulToast, type ParkNotice } from './components/SoulToast.js'
import { ipcMessage, playIIParkCue, useIIParkState, useIIParkStore } from './state/store.js'

const StudioDrawer = lazy(() => import('./components/StudioDrawer.js').then(module => ({ default: module.StudioDrawer })))
const BossChatModal = lazy(() => import('./components/BossChatModal.js').then(module => ({ default: module.BossChatModal })))
const SecretaryModal = lazy(() => import('./components/SecretaryModal.js').then(module => ({ default: module.SecretaryModal })))
const MeetingDrawer = lazy(() => import('./components/MeetingDrawer.js').then(module => ({ default: module.MeetingDrawer })))
const NewMeetingModal = lazy(() => import('./components/NewMeetingModal.js').then(module => ({ default: module.NewMeetingModal })))
const AudienceModal = lazy(() => import('./components/AudienceModal.js').then(module => ({ default: module.AudienceModal })))

const SettingsModal = lazy(() => import('./components/SettingsModal.js').then(module => ({ default: module.SettingsModal })))
const NotebookModal = lazy(() => import('./components/NotebookModal.js').then(module => ({ default: module.NotebookModal })))
const SessionModal = lazy(() => import('./components/SessionModal.js').then(module => ({ default: module.SessionModal })))
const ProfileModal = lazy(() => import('./components/editionProfile.js').then(module => ({ default: module.ProfileModal })))
const ProjectLibraryDrawer = lazy(() => import('./components/ProjectLibraryDrawer.js').then(module => ({ default: module.ProjectLibraryDrawer })))
const SkillLibrary = lazy(() => import('./components/SkillLibrary.js'))

interface ErrorBoundaryState {
  error: Error | null
}

export class IIParkErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  private unsubscribe?: () => void

  componentDidMount() { this.unsubscribe = subscribeLanguage(() => this.forceUpdate()) }
  componentWillUnmount() { this.unsubscribe?.() }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="startup">
        <div className="startup-error">
          <img className="splash-logo" src={brandLogo} alt="" />
          <h2>{t('app.loadingError')}</h2>
          <p className="danger" style={{ fontSize: 13 }}>
            {ipcMessage(this.state.error) || t('common.unknown')}
          </p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="primary"
              onClick={() => this.setState({ error: null })}
            >
              {t('app.recover')}
            </button>
            <button type="button" onClick={() => window.location.reload()}>
              {t('app.reload')}
            </button>
          </div>
        </div>
      </div>
    )
  }
}

interface SessionDialogTarget {
  sessionId: string
  taskId: string
  workItemId?: string
  robotId?: string
  employeeName?: string
  taskTitle?: string
}

export function App() {
  useLanguage()
  const store = useIIParkStore()
  const ready = useIIParkState((s) => s.ready)
  const error = useIIParkState((s) => s.error)
  const choosingSecretary = useIIParkState(s => s.hud?.secretary.presetId === null)
  const [guideOpen, setGuideOpen] = useState(false)
  // Only a new company goes through the initial secretary selection.
  useEffect(() => {
    if (choosingSecretary) setGuideOpen(true)
  }, [choosingSecretary])

  if (!ready) {
    return (
      <div className="startup">
        <div>
          <img className="splash-logo" src={brandLogo} alt="" />
          <h2>IIPark</h2>
          {error ? (
            <>
              <p className="danger" dir="auto">{error}</p>
              <button type="button" className="primary" onClick={() => void Promise.all([store.refreshProjects(), store.refresh()])}>
                {t('common.retry')}
              </button>
            </>
          ) : (
            <p>{t('common.loading')}</p>
          )}
        </div>
      </div>
    )
  }

  if (choosingSecretary) return <section className="secretary-welcome"><SecretaryPicker /></section>
  return <BossAccountProvider><CampusApp guideOpen={guideOpen} setGuideOpen={setGuideOpen} /></BossAccountProvider>
}

type NoticeSource = string | ParkNotice | ((translate: Translate) => string)

// Keep the same notice and deadline while the language changes. Plain
// strings and thread titles belong to their source and must stay intact.
export function createParkNotice(message: NoticeSource): ParkNotice {
  if (typeof message === 'function') return { get text() { return message(t) } }
  return typeof message === 'string' ? { text: message } : message
}

function CampusApp({ guideOpen, setGuideOpen }: { guideOpen: boolean; setGuideOpen: (open: boolean) => void }) {
  const store = useIIParkStore()
  const error = useIIParkState(s => s.error)
  const hud = useIIParkState((s) => s.hud)
  const appInfo = useIIParkState((s) => s.appInfo)
  const update = useIIParkState(s => s.desktopUpdate)
  const readyVersion = update?.phase === 'ready' ? update.version : null
  const settingsLabel = readyVersion
    ? t('common.settings') + ' · ' + t('updates.ready', { version: readyVersion })
    : t('common.settings')
  const { shortcuts, label: shortcutLabel, title: shortcutTitle } = useShortcuts()
  const accounts = useIIParkState(s => s.accounts)
  const unavailableAccounts = Object.values(accounts?.providers ?? {}).filter(a => a.loadError)
  const destination = useIIParkState((s) => s.destination)

  const canvasRef = useRef<CampusCanvasHandle | null>(null)
  // Undefined before the first visible frame, null once the opening is over.
  const arrivals = useRef<ArrivalSequence | null | undefined>(undefined)
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [selectedRoomId, setSelectedRoomId] = useState<string | undefined>(undefined)
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>(undefined)
  const [selectedRobotId, setSelectedRobotId] = useState<string | undefined>(undefined)
  const [highlightProjectId, setHighlightProjectId] = useState<string | undefined>(undefined)

  const [meetingId, setMeetingId] = useState<string>()
  const [newMeeting, setNewMeeting] = useState(false)
  const lastMeeting = useRef<string | undefined>(undefined)
  const selectedMeeting = hud?.meetings.find(m => m.id === meetingId)
  const waitingMeeting = pendingMeeting(hud?.meetings)
  const openTabs = hud?.meetings.filter(m => !m.archived) ?? []
  const awaitingDispatch = openTabs.filter(m => m.status === 'concluded' && m.undispatchedActionCount > 0)
  const dispatchCount = awaitingDispatch.reduce((sum, m) => sum + m.undispatchedActionCount, 0)
  const { intlLocale } = useLanguage()
  const number = (n: number) => n.toLocaleString(intlLocale)
  const meetingReminder = waitingMeeting ? t('common.reply') : dispatchCount ? t('app.dispatch', { value: number(dispatchCount) }) : undefined
  const activeMeetings = openTabs.filter(m => m.status === 'active')
  const activeCount = activeMeetings.length
  const meetingLabel = t('app.meetings') + ' · ' + (meetingReminder ?? t('app.active', { value: number(activeCount) }))
  const lastTab = openTabs.find(m => m.id === lastMeeting.current)
  const roomMeeting = (selectedMeeting?.archived ? undefined : selectedMeeting) ?? waitingMeeting ?? awaitingDispatch[0] ??
    (lastTab?.status === 'active' ? lastTab : activeMeetings[0]) ?? lastTab ?? openTabs[0]

  const bossChats = useBossChats()
  const [bossComputer, setBossComputer] = useState<{ sessionId?: string }>()
  const [dispatchFile, setDispatchFile] = useState<{ path: string; project: string }>()
  const [secretaryOpen, setSecretaryOpen] = useState(false)
  const [secretaryTarget, setSecretaryTarget] = useState<{ threadId?: string; pending: boolean }>()
  const [secretaryMentionBotId, setSecretaryMentionBotId] = useState<string | undefined>(undefined)
  const replies = useIIParkState(s => s.secretaryReplies)
  const previousReplies = useRef(replies)
  const unreadThreads = hud?.threads.filter(t => replies.get(t.id)?.unread) ?? []
  const firstUnreadId = unreadThreads[0]?.id
  // Keep the report and its visitor together when reading clears the queue entry.
  const [audience, setAudience] = useState<EscalationItem>()
  const audienceOpen = !!audience
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [directoryOpen, setDirectoryOpen] = useState(false)
  const [waitingForOverview, setWaitingForOverview] = useState(guideOpen)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [hireOpen, setHireOpen] = useState<false | 'menu' | 'quick'>(false)
  const [watchingThreadId, setWatchingThreadId] = useState<string>()
  const interview = hud?.threads.find(thread => thread.recruitment)
  const [settingsOpen, setSettingsOpen] = useState<false | 'providers' | 'campus' | 'boss' | AgentKind>(false)
  const [profileBotId, setProfileBotId] = useState<string | null>(null)
  const [notebookBotId, setNotebookBotId] = useState<string | null>(null)
  const [employeeChat, setEmployeeChat] = useState<{ botId: string; sessionId?: string; fromWalk?: boolean; newHire?: boolean; workItemId?: string }>()
  const chatMember = employeeChat && hud?.roster.find(r => r.botId === employeeChat.botId)
  const openEmployeeChat = (botId: string, sessionId?: string) => setEmployeeChat({ botId, sessionId })
  const [sessionTarget, setSessionTarget] = useState<SessionDialogTarget | null>(null)
  const [notice, setNotice] = useState<ParkNotice | null>(null)

  const notify = useCallback((message: NoticeSource) => {
    const next = createParkNotice(message)
    setNotice(next)
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => setNotice(null), next.kind === 'reply' ? 6500 : 3200)
  }, [])

  useEffect(() => {
    if (readyVersion) notify(translate => translate('updates.ready', { version: readyVersion }))
  }, [notify, readyVersion])

  const quotas = useCampusQuotas(hud?.secretary.name, notify)
  const projects = useIIParkState(s => s.projects)
  const rosterKey = hud?.roster.filter(r => !r.retired).map(r => r.botId).join(',')
  const lastCompletion = hud?.recentCompleted[0]?.updatedAt
  useEffect(() => {
    const refresh = () => { void store.refreshLibrary() }
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [store, projects, rosterKey, lastCompletion])

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
    }
  }, [])

  const onCampus = !error && !destination &&
    !selectedRoomId && !selectedMeeting && !meetingId && !newMeeting &&
    !bossComputer && !secretaryOpen && !audienceOpen && !projectsOpen && !libraryOpen && !hireOpen && !settingsOpen &&
    !profileBotId && !notebookBotId && !employeeChat && !sessionTarget

  const showOverview = useCallback((fit: boolean) => {
    setSelectedRoomId(undefined)
    setMeetingId(undefined)
    if (fit) {
      setSelectedTaskId(undefined)
      setSelectedRobotId(undefined)
      canvasRef.current?.fit()
    } else setSecretaryOpen(false)
  }, [])
  const edition = useCampusEdition({ active: onCampus && !watchingThreadId && !guideOpen, quotas, queued: !!hud?.queue.length, arrivals, notify, showOverview })
  const { dismiss, closePanel, escape, modalOpen } = edition
  const guideOnCampus = guideOpen && onCampus && !watchingThreadId && !modalOpen && !edition.panel && !edition.focusedRoom

  // Follow store.destination (e.g. after hiring or external navigation)
  useEffect(() => {
    if (!destination || !hud) return
    const member = hud.roster.find((r) => r.botId === destination.botId && !r.retired)
    if (member) {
      dismiss()
      const roomId = member.studioId ?? `studio-${member.botId}`
      setMeetingId(undefined)
      setSelectedRoomId(roomId)
      setSelectedTaskId(destination.taskId)
      if (destination.taskId) setEmployeeChat({ botId: member.botId, sessionId: destination.taskId })
      setSelectedRobotId(undefined)
      canvasRef.current?.focusRoom(roomId)
    }
    if (destination.line) notify(destination.line)
    store.clearDestination()
  }, [destination, hud, notify, store, dismiss])

  const activeRoster = useMemo(
    () => (hud?.roster ?? []).filter((r) => !r.retired),
    [hud?.roster]
  )
  const previousRoster = useRef(activeRoster)
  useEffect(() => {
    const before = new Map(previousRoster.current.map(member => [member.botId, member.stats]))
    previousRoster.current = activeRoster
    for (const { botId, stats } of activeRoster) {
      const prior = before.get(botId)
      if (!prior) continue
      const kind = stats.praised > prior.praised ? 'approve' : stats.revised > prior.revised ? 'revise' : null
      if (!kind) continue
      canvasRef.current?.celebrate(botId, kind)
      playIIParkCue(kind, hud?.config.ui.soundEnabled)
    }
  }, [activeRoster, hud?.config.ui.soundEnabled])

  const projectCount = hud?.projects.length ?? 0

  const selectedRoom = useMemo(() => {
    if (!selectedRoomId || !hud) return undefined
    return hud.layout.rooms.find((r) => r.id === selectedRoomId)
  }, [selectedRoomId, hud])

  const selectedMember = useMemo(() => {
    if (!selectedRoomId || !hud) return undefined
    return activeRoster.find(
      (r) => r.studioId === selectedRoomId || `studio-${r.botId}` === selectedRoomId
    )
  }, [selectedRoomId, hud, activeRoster])

  useEffect(() => {
    if (!selectedRoomId || !hud || selectedMember || selectedRoom || selectedRoomId === 'boss') return
    setSelectedRoomId(undefined)
    setSelectedTaskId(undefined)
    setSelectedRobotId(undefined)
  }, [selectedRoomId, selectedMember, selectedRoom, hud])

  const officeId = hud?.layout.rooms.find(room => room.kind === 'boss_office')?.id ?? 'boss'

  const openMeeting = useCallback((id: string) => {
    dismiss()
    setNewMeeting(false)
    setSecretaryOpen(false)
    setSelectedRoomId(undefined)
    setSelectedTaskId(undefined)
    setSelectedRobotId(undefined)
    setMeetingId(id)
    lastMeeting.current = id
  }, [dismiss])

  const openMeetings = useCallback(() => {
    if (roomMeeting) openMeeting(roomMeeting.id)
    else setNewMeeting(true)
  }, [openMeeting, roomMeeting])

  const openSecretary = useCallback((botId?: string, threadId?: string, pending = false) => {
    setDispatchFile(undefined)
    setSecretaryMentionBotId(botId)
    setSecretaryTarget({ threadId, pending })
    setSecretaryOpen(true)
  }, [])

  const chatWithNewHire = (botId: string) => {
    setSecretaryOpen(false)
    setHireOpen(false)
    setEmployeeChat({ botId, newHire: true })
  }
  const watchInterview = useCallback((threadId: string) => {
    dismiss()
    showOverview(false)
    setHireOpen(false)
    setWatchingThreadId(threadId)
  }, [dismiss, showOverview])
  const leaveInterview = useCallback(() => setWatchingThreadId(undefined), [])
  const reviewInterview = useCallback((threadId: string) => {
    setWatchingThreadId(undefined)
    setHireOpen(false)
    setNotice(null)
    openSecretary(undefined, threadId)
  }, [openSecretary])
  const onOverview = onCampus && !modalOpen && !edition.panel && !edition.focusedRoom && !edition.dialogue
  const watchingInterview = onOverview && !!watchingThreadId && interview?.id === watchingThreadId
  const stage = interview?.recruitment?.stage
  const reviewPending = !watchingInterview && (stage === 'ready' || stage === 'failed')
  const showReview = reviewPending && (!firstUnreadId || firstUnreadId === interview?.id)
  const canToggleSecretary = !bossComputer && !newMeeting && !employeeChat && !sessionTarget &&
    !notebookBotId && !profileBotId && !hireOpen && !projectsOpen && !libraryOpen && !settingsOpen && !audienceOpen
  useEffect(() => {
    const previous = previousReplies.current
    previousReplies.current = replies
    if (secretaryOpen || previous === replies) return
    const thread = hud?.threads.find(t => {
      const reply = replies.get(t.id)
      return reply?.unread && reply.id !== previous.get(t.id)?.id
    })
    if (!thread || thread.openCards > 0 || (watchingInterview && thread.id === interview?.id)) return
    notify({ kind: 'reply', threadId: thread.id, text: thread.title })
  }, [replies, hud?.threads, secretaryOpen, watchingInterview, interview?.id, notify])

  const previousInterview = useRef(interview)
  useEffect(() => {
    if (!onOverview) leaveInterview()
    const previous = previousInterview.current
    previousInterview.current = interview
    if (watchingInterview && stage === 'failed') reviewInterview(interview.id)
    else if (onOverview && reviewPending && previous?.id === interview?.id && previous?.recruitment?.stage === 'interviewing') {
      notify(translate => stage === 'ready' ? translate('app.hireReady', { value: interview?.recruitment?.name ?? translate('app.hiring') })
        : translate('app.incomplete') + ' · ' + translate('app.hireHelp'))
    }
  }, [onOverview, watchingInterview, stage, interview, reviewPending, leaveInterview, reviewInterview, notify])

  const openAudience = useCallback(
    (taskId?: string) => {
      const entry = taskId ? hud?.queue.find(item => item.id === taskId) : hud?.queue[0]
      if (!entry) {
        notify(translate => translate(taskId ? 'app.handled' : 'app.empty'))
        return
      }
      setAudience(entry)
    },
    [hud?.queue, notify]
  )

  const focusStudioByBot = useCallback(
    (botId: string, taskId?: string) => {
      const member = activeRoster.find((r) => r.botId === botId)
      if (!member) {
        notify(translate => translate('app.gone'))
        return
      }
      const roomId = member?.studioId ?? `studio-${botId}`
      dismiss()
      setMeetingId(undefined)
      setSecretaryOpen(false)
      setSelectedRoomId(roomId)
      if (taskId) setEmployeeChat({ botId, sessionId: taskId })
      setSelectedTaskId(taskId)
      setSelectedRobotId(undefined)
      canvasRef.current?.focusRoom(roomId)
    },
    [activeRoster, notify, dismiss]
  )

  const handleSelectRoom = useCallback((roomId?: string, taskId?: string, robotId?: string) => {
    if (!roomId && edition.focusedRoom) {
      escape()
      return
    }
    if (roomId) closePanel()
    if (roomId === LIBRARY_ID) {
      setLibraryOpen(true)
      void store.refreshLibrary()
      return
    }
    if (roomId === MEETING_ROOM_ID) {
      openMeetings()
      return
    }
    setMeetingId(undefined)
    setSelectedRoomId(roomId)
    setSelectedTaskId(taskId)
    setSelectedRobotId(robotId)
    if (!roomId) canvasRef.current?.fit()
  }, [openMeetings, closePanel, edition.focusedRoom, escape, store])

  const callSecretary = useCallback(() => {
    if (showReview && interview) reviewInterview(interview.id)
    else openSecretary(undefined, firstUnreadId)
  }, [showReview, interview, reviewInterview, openSecretary, firstUnreadId])
  const campusBlocked = !canToggleSecretary || modalOpen || !!meetingId || !!edition.panel ||
    !!edition.focusedRoom || (!!edition.dialogue && !edition.canWalk)

  // Dialogs and local controls get first refusal. Escape always closes one layer.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
      if (libraryOpen) {
        if (e.key === 'Escape') setLibraryOpen(false)
        return
      }
      if (bossComputer && !settingsOpen) {
        if (e.key === 'Escape') setBossComputer(undefined)
        return
      }
      if (newMeeting || document.querySelector('.meeting-new[role=dialog]')) {
        if (e.key === 'Escape' && !document.querySelector('.meeting-new[role=dialog]')) setNewMeeting(false)
        return
      }
      if (e.key === 'Escape') {
        // AudienceModal handles Escape after its controls.
        if (audienceOpen && !sessionTarget && !employeeChat) {
          if (!document.querySelector('.iipark-audience')) setAudience(undefined)
          return
        }
        if (sessionTarget) {
          setSessionTarget(null)
        } else if (employeeChat) {
          setEmployeeChat(undefined)
        } else if (notebookBotId) {
          // The notebook checks both drafts before closing.
          return
        } else if (profileBotId) {
          setProfileBotId(null)
        } else if (settingsOpen) {
          setSettingsOpen(false)
        } else if (hireOpen) {
          setHireOpen(false)
        } else if (projectsOpen) {
          setProjectsOpen(false)
        } else if (secretaryOpen) {
          setSecretaryOpen(false)
        } else if (watchingInterview) {
          leaveInterview()
        } else if (escape()) {
          return
        } else if (meetingId) {
          setMeetingId(undefined)
          canvasRef.current?.fit()
        } else if (selectedRoomId) {
          setSelectedRoomId(undefined)
          setSelectedTaskId(undefined)
          setSelectedRobotId(undefined)
          canvasRef.current?.fit()
        }
        return
      }

      if (campusBlocked || !e.code) return
      const binding = shortcutFromEvent(e)
      const action = shortcutActions.find(id => shortcuts[id] === binding)
      if (!action || (secretaryOpen && action !== 'secretary')) return
      const target = e.target instanceof Element ? e.target : null
      const directoryKey = action === 'rooms' || action === 'staff'
      if (binding === 'Space' && target?.closest('input, textarea, select, button, summary, [contenteditable], [role=button]')) return
      if (!secretaryOpen && document.querySelector('#root > main[inert], dialog[open]')) return
      if (!secretaryOpen && target?.closest('input, textarea, select, [contenteditable]') &&
          !(directoryKey && target.closest('.campus-switcher'))) return
      e.preventDefault()
      if (e.repeat) return
      if (watchingInterview && (directoryKey || action === 'overview')) leaveInterview()
      switch (action) {
        case 'secretary': return secretaryOpen ? setSecretaryOpen(false) : callSecretary()
        case 'audience': return openAudience()
        case 'computer': return setBossComputer({})
        case 'projects': return setProjectsOpen(true)
        case 'meetings': return openMeetings()
        case 'hire': return setHireOpen('menu')
        case 'overview': return handleSelectRoom(undefined)
        case 'office': return handleSelectRoom(officeId)
        case 'rooms':
        case 'staff': return canvasRef.current?.toggleDirectory(action)
        case 'library': return handleSelectRoom(LIBRARY_ID)
        case 'settings': return setSettingsOpen('providers')
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    audienceOpen,
    bossComputer,
    escape,
    campusBlocked,
    newMeeting,
    meetingId,
    sessionTarget,
    employeeChat,
    notebookBotId,
    profileBotId,
    settingsOpen,
    hireOpen,
    watchingInterview,
    leaveInterview,
    projectsOpen,
    libraryOpen,
    secretaryOpen,
    shortcuts,
    callSecretary,
    openMeetings,
    handleSelectRoom,
    officeId,
    selectedRoomId,
    openAudience
  ])

  const config = hud!.config
  const reply = notice?.kind === 'reply' && replies.get(notice.threadId)?.unread ? notice : undefined

  return (
    <CampusEnvironmentProvider city={config.ui.city}>
      <header className={appInfo?.isMac ? 'is-mac' : undefined}>
        <h1 className="brand" title={config.name || 'IIPark'}>
          <img src={brandLogo} alt="" draggable={false} />
          <span>{config.name || 'IIPark'}</span>
        </h1>
        <nav className="workspace-nav" aria-label={t('app.workspace')}>
          <button type="button" data-guide="projects" className="project-entry" aria-label={t('app.projects')} title={shortcutTitle('projects', t('app.projects'))}
            aria-pressed={projectsOpen || !!highlightProjectId} onClick={() => setProjectsOpen(v => !v)}>
            <FolderOpen size={17} />{t('app.projects')}<b>{number(projectCount)}</b>
          </button>
          <button type="button" className="meeting-entry" aria-pressed={!!meetingId}
            aria-label={meetingLabel}
            title={shortcutTitle('meetings', meetingLabel)} onClick={openMeetings}>
            <MessagesSquare size={17} />{t('app.meetings')}
            {meetingReminder ? <b className="session-attention">{meetingReminder}</b> : activeCount > 0 && <b className="session-running">{number(activeCount)}</b>}
          </button>
        </nav>
        <div className="tools">
          <button type="button" data-guide="secretary" className="primary secretary-entry"
            onClick={callSecretary}
            title={shortcutTitle('secretary', showReview ? t('app.hiring') : firstUnreadId ? t('app.unreadChats', { value: number(unreadThreads.length) }) + ' · ' + unreadThreads[0]!.title : t('app.secretary'))}>
            <MessageCircle size={16} />
            {showReview ? (stage === 'ready' ? t('app.screening') : t('app.incomplete')) : t('app.secretary')}
            {firstUnreadId ? <b aria-label={t('app.unreadChats', { value: number(unreadThreads.length) })}>{number(unreadThreads.length)}</b> :
              !showReview && shortcuts.secretary && <kbd>{shortcutLabel('secretary')}</kbd>}
          </button>
          <button type="button" data-guide="hire" aria-label={t('app.staff')} title={shortcutTitle('hire', t('app.staff'))} onClick={() => setHireOpen('menu')}>
            <UserRoundPlus size={17} />{t('app.staff')}
          </button>
          {edition.toolbar}
          <button type="button" data-guide="settings" aria-label={settingsLabel} title={shortcutTitle('settings', settingsLabel)}
            className={readyVersion ? 'update-ready' : undefined} onClick={() => setSettingsOpen(readyVersion ? 'campus' : 'providers')}>
            <IIParkIcon name="settings" />
          </button>
          <BossAccountEntry onClick={() => setSettingsOpen('boss')} />
        </div>
      </header>

      <main>
        <CampusCanvas
          ref={canvasRef}
          arrivals={arrivals}
          canWalk={edition.canWalk || guideOnCampus}
          onOverviewReady={waitingForOverview ? () => setWaitingForOverview(false) : undefined}
          {...edition.canvasProps}
          walkChatId={employeeChat?.fromWalk ? chatMember?.botId : undefined}
          onWalkChat={botId => setEmployeeChat({ botId, fromWalk: true })}
          onOpenChat={openEmployeeChat}
          quotas={quotas}
          onOpenSettings={kind => setSettingsOpen(kind ?? 'providers')}
          onOpenCampusSettings={() => setSettingsOpen('campus')}
          meetingId={roomMeeting?.id}
          selectedRoomId={audienceOpen ? officeId : edition.focusedRoom ?? selectedMeeting?.roomId ?? selectedRoomId}
          selectedTaskId={selectedTaskId}
          highlightProjectId={highlightProjectId}
          audience={audience}
          onSelectRoom={handleSelectRoom}
          bossSessions={bossChats.sessions ?? []}
          onOpenBossComputer={sessionId => setBossComputer({ sessionId })}
          onOpenSecretary={() => openSecretary(undefined, firstUnreadId)}
          onOpenAudience={openAudience}
          onOpenProjects={() => setProjectsOpen(true)}
          onOpenHire={() => setHireOpen('menu')}
          onQuickHire={() => setHireOpen('quick')}
          onDirectoryChange={guideOpen ? setDirectoryOpen : undefined}
          interview={interview}
          watchingInterview={watchingInterview}
          onLeaveInterview={leaveInterview}
          onCandidateArrived={reviewInterview}
        />

        {edition.dialogue}
        {edition.panel ?? (meetingId ? (
          <Suspense fallback={<aside className="meeting-drawer"><div className="scroll">{t('app.meeting') + ' · ' + t('common.loading')}</div></aside>}>
            <MeetingDrawer meetingId={meetingId} onSelect={openMeeting} onNew={() => setNewMeeting(true)}
              onClose={() => handleSelectRoom(undefined)} onNotify={notify} />
          </Suspense>
        ) : selectedMember ? (
          <Suspense fallback={<section className="studio-profile" role="status">{t('app.studio') + ' · ' + t('common.loading')}</section>}>
            <StudioDrawer
              key={selectedMember.botId}
              member={selectedMember}
              onNavigateMeeting={openMeeting}
              selectedTaskId={selectedTaskId}
              initialRobotId={selectedRobotId}
              chatOpen={!!employeeChat}
              onClose={() => handleSelectRoom(undefined)}
              onOpenProfile={(botId) => setProfileBotId(botId)}
              onOpenNotebook={(botId) => setNotebookBotId(botId)}
              onOpenChat={openEmployeeChat}
              onOpenSession={(sessionId, taskId, employeeName, taskTitle, robotId) =>
                setSessionTarget({ sessionId, taskId, employeeName, taskTitle, robotId })
              }
              onNotify={notify}
            />
          </Suspense>
        ) : selectedRoomId === officeId ? (
          <>
            {edition.bossDetails}
            <OfficeQueue key={store.spaceKey} queue={hud!.queue} roster={activeRoster} onSelect={openAudience}
              onOpenTask={item => setEmployeeChat({ botId: item.botId, sessionId: item.sessionId, workItemId: item.id })}
              onClose={() => handleSelectRoom(undefined)} />
          </>
        ) : null)}
      </main>

      {/* Modals & Drawers */}
      {edition.modal}
      {newMeeting && (
        <Suspense fallback={<div className="iipark-backdrop" role="status">{t('app.meeting') + ' · ' + t('common.loading')}</div>}>
          <NewMeetingModal onClose={() => setNewMeeting(false)}
            onCreated={openMeeting} onHistory={openMeeting} />
        </Suspense>
      )}

      {bossComputer && (
        <Suspense fallback={null}>
          <BossChatModal
            {...bossChats}
            initialId={bossComputer.sessionId}
            onSettings={() => setSettingsOpen('providers')}
            onClose={() => setBossComputer(undefined)}
          />
        </Suspense>
      )}
      {secretaryOpen && (
        <Suspense fallback={<div className="iipark-backdrop" role="status">{t('app.secretary') + ' · ' + t('common.loading')}</div>}>
          <SecretaryModal
            {...edition.secretaryProps}
            initialThreadId={secretaryTarget?.threadId}
            focusPending={secretaryTarget?.pending}
            onSettings={() => setSettingsOpen('providers')}
            onRecruited={chatWithNewHire}
            onInterview={watchInterview}
            initialMentionBotId={secretaryMentionBotId}
            initialFile={dispatchFile}
            onClose={() => setSecretaryOpen(false)}
            onNavigateMeeting={openMeeting}
            onNavigateStudio={(botId, taskId) => focusStudioByBot(botId, taskId)}
            onOpenNotebook={(botId) => setNotebookBotId(botId)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {audienceOpen && (
        <Suspense fallback={null}>
          <AudienceModal
            selected={audience}
            onClose={() => setAudience(undefined)}
            onSelect={setAudience}
            onOpenChat={(botId, sessionId, workItemId) => {
              setAudience(undefined)
              setEmployeeChat({ botId, sessionId, workItemId })
            }}
            onOpenSession={(sessionId, taskId, employeeName, taskTitle, robotId, workItemId) =>
              setSessionTarget({ sessionId, taskId, employeeName, taskTitle, robotId, workItemId })
            }
            onNotify={notify}
          />
        </Suspense>
      )}

      {libraryOpen && <Suspense fallback={null}>
        <SkillLibrary roster={activeRoster} onClose={() => setLibraryOpen(false)} />
      </Suspense>}

      {projectsOpen && (
        <Suspense fallback={null}>
          <ProjectLibraryDrawer
            onDispatch={(path, project, botId) => {
              setProjectsOpen(false)
              openSecretary(botId)
              setDispatchFile({ path, project })
            }}
            highlightProjectId={highlightProjectId}
            onHighlightProject={setHighlightProjectId}
            onClose={() => setProjectsOpen(false)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {hireOpen && (
        <HireModal
          initialMode={hireOpen}
          onClose={() => setHireOpen(false)}
          onQuickHired={name => {
            setHireOpen(false)
            notify(translate => translate('app.joined', { value: name }))
          }}
          interview={interview}
          onInterview={watchInterview}
          onReview={reviewInterview}
          onRehired={botId => {
            setHireOpen(false)
            store.visit(botId, undefined, () => t('app.welcome'))
          }}
        />
      )}

      {settingsOpen === 'boss' ? (
        <BossAccountPanel onClose={() => setSettingsOpen(false)} />
      ) : settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal initialTab={settingsOpen} onClose={() => setSettingsOpen(false)} onNotify={notify}
            onShowGuide={secretaryOpen || bossComputer || edition.panel || edition.focusedRoom || modalOpen ? undefined : () => {
              showOverview(true)
              setGuideOpen(true)
            }} />
        </Suspense>
      )}

      {profileBotId && (
        <Suspense fallback={null}>
          <ProfileModal
            botId={profileBotId}
            onClose={() => setProfileBotId(null)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {notebookBotId && (
        <Suspense fallback={null}>
          <NotebookModal
            botId={notebookBotId}
            onClose={() => setNotebookBotId(null)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {employeeChat && chatMember && (
        <Suspense fallback={<div className="iipark-backdrop" role="status">{t('app.chat') + ' · ' + t('common.loading')}</div>}>
          <EmployeeChatModal
            key={[chatMember.botId, employeeChat.sessionId, employeeChat.workItemId].join(':')}
            member={chatMember}
            newHire={employeeChat.newHire}
            sessionId={employeeChat.sessionId}
            workItemId={employeeChat.workItemId}
            onClose={() => setEmployeeChat(undefined)}
            onWorkflow={(sessionId, taskTitle, workItemId) => setSessionTarget({
              sessionId, taskId: sessionId, employeeName: chatMember.name, taskTitle, workItemId
            })}
            onAudience={taskId => { setEmployeeChat(undefined); openAudience(taskId) }}
          />
        </Suspense>
      )}

      {sessionTarget && (
        <Suspense fallback={null}>
          <SessionModal
            key={sessionTarget.workItemId ?? sessionTarget.taskId}
            workItemId={sessionTarget.workItemId}
            initialRobotId={sessionTarget.robotId}
            fromAudience={audienceOpen}
            onOpenChat={employeeChat ? undefined : botId => {
              setSessionTarget(null)
              setAudience(undefined)
              setEmployeeChat({ botId, sessionId: sessionTarget.sessionId, workItemId: sessionTarget.workItemId })
            }}
            onOpenAudience={requestId => {
              setSessionTarget(null)
              setEmployeeChat(undefined)
              openAudience(requestId)
            }}
            sessionId={sessionTarget.sessionId}
            taskId={sessionTarget.taskId}
            employeeName={sessionTarget.employeeName}
            taskTitle={sessionTarget.taskTitle}
            onClose={() => setSessionTarget(null)}
          />
        </Suspense>
      )}

      {!error && !settingsOpen && unavailableAccounts.length > 0 && (
        <div className="sync-warning" role="alert">
          {t('app.recordError', { value: new Intl.ListFormat(intlLocale).format(unavailableAccounts.map(a => engineLabel(a.provider))) })}
          <button className="small" onClick={() => setSettingsOpen(unavailableAccounts[0]!.provider)}>{t('common.settings')}</button>
        </div>
      )}
      {error && (
        <div className="sync-warning" role="alert">
          <bdi>{error}</bdi>
          <button className="small" onClick={() => void store.refresh()}>{t('app.sync')}</button>
        </div>
      )}
      {!secretaryOpen && <SecretaryReminders
        pending={hud!.threads.filter(t => t.openCards > 0 && !(watchingInterview && t.id === interview?.id))}
        reply={reply}
        onOpen={canToggleSecretary ? (id, pending) => openSecretary(undefined, id, pending) : undefined}
        onDismiss={() => setNotice(null)} />}
      <SoulToast notice={notice?.kind === 'reply' ? null : notice} onDismissNotice={() => setNotice(null)} />
      {guideOpen && <CampusGuide active={guideOnCampus && !waitingForOverview && !directoryOpen} onClose={() => setGuideOpen(false)} />}
    </CampusEnvironmentProvider>
  )
}
