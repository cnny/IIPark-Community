import { prepareFirstTitle } from '../agents/session-title.js'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  BOSS_ID,
  COMPANY_PRESETS,
  COMPANY_SCHEMA,
  DEFAULT_LOOK_AROUND_CONFIG,
  MAX_SECRETARY_THREADS,
  MEETING_ROOM_ID,
  type CompanyCommandResult,
  type CompanyQuery,
  type CompanyRuntimeSnapshot,
  type CompanyStreamEvent,
  type EmployeeWorkPatch,
  type Meeting,
  type MeetingMessage,
  type MeetingSummary,
  type MemoryEntry,
  type NotebookDocument,
  type RobotTraceResult,
  type RosterEntry,
  type SecretaryCard,
  type SecretaryThread,
  type SecretaryThreadSummary,
  type SoulEntry,
  type TaskDetail
} from '../../shared/company.js'
import {
  createMockCommands, checkMockSpace, mockCandidateAvatar, mockMeetingFields, mockHireFields, mockHireResult, applyMockPreferences
} from './edition-mock.js'
import { meetingLastText } from '../../shared/main-display.js'
import { employeeModelSettings } from '../../shared/employees.js'
import { recruitmentSummary, type InterviewInput } from './recruitment.js'
import { interviewInput, interviewPlan } from './edition-secretary.js'
import { dismissPendingDispatchPlans, dismissSecretaryCard } from './secretary-proposal.js'
import { profileFields } from './edition-options.js'
import { applySecretaryChoice, resolveBossAvatar } from './tools.js'
import { isEmptySecretaryThread, lastSecretaryChoice, normalizeDispatchMounts, sameModelSelection } from '../../shared/company-logic.js'
import { ensurePublicRooms } from './people-registry.js'
import { EMPTY_MEMORY_MD, serializeMemoryMarkdown, serializeSoulMarkdown, utf8Bytes } from './soul.js'
import type { CompanyIpcService } from './ipc.js'

function summarizeMockMeeting(m: Meeting): MeetingSummary {
  const last = m.messages.at(-1)
  return {
    id: m.id,
    hostId: m.hostId,
    ...mockMeetingFields(m),
    scene: m.scene,
    roomId: m.roomId,
    topic: m.topic,
    title: m.title,
    status: m.status,
    ...(m.archived ? { archived: true } : {}),
    participantIds: [...m.participantIds],
    projectIds: [...m.projectIds],
    activeSpeakerIds: [...m.activeSpeakerIds],
    queuedSpeakerIds: [...m.queuedSpeakerIds],
    hopCount: m.hopCount,
    maxAutoHops: m.maxAutoHops,
    ...(m.autoPausedReason !== undefined ? { autoPausedReason: m.autoPausedReason } : {}),
    messageCount: m.messages.length,
    ...(last ? { lastSpeakerId: last.senderId } : {}),
    ...(last?.mentions.length ? { lastMentions: [...last.mentions] } : {}),
    ...meetingLastText(last),
    lastText: last ? last.text.slice(0, 120) : '',
    hasConclusion: Boolean(m.conclusion),
    undispatchedActionCount: (m.conclusion?.actionItems ?? []).filter(i => !i.dispatchedTaskId).length,
    updatedAt: m.updatedAt
  }
}

function summarizeMockThread(thread: SecretaryThread): SecretaryThreadSummary {
  const last = thread.messages.at(-1)
  return {
    id: thread.id,
    title: thread.title,
    ...(thread.titleKind && { titleKind: thread.titleKind }),
    isEmpty: isEmptySecretaryThread(thread),
    ...(thread.config !== undefined ? { config: thread.config } : {}),
    updatedAt: thread.updatedAt,
    lastText: last ? last.text.slice(0, 120) : '',
    pending: thread.recruitment?.stage === 'interviewing',
    ...(thread.recruitment && { recruitment: recruitmentSummary(thread) }),
    openCards: thread.cards.filter(c => c.status === 'pending').length,
    ...(thread.archived ? { archived: true } : {})
  }
}

export type MockProfileEdit = (
  snap: CompanyRuntimeSnapshot,
  patch: EmployeeWorkPatch & { botId: string },
  customize?: (member: CompanyRuntimeSnapshot['roster'][number]) => void
) => CompanyCommandResult

export function createMockCompanyService(
  spaceKey: string,
  fixturesDir: string,
  broadcast?: (event: CompanyStreamEvent) => void
): CompanyIpcService {
  let state: CompanyRuntimeSnapshot | null = null
  let initPromise: Promise<CompanyRuntimeSnapshot> | null = null
  let mockSeq = 0
  let streamReplayed = false
  const quickHires = new Map<string, string>()
  const threads = new Map<string, SecretaryThread>()
  const meetings = new Map<string, Meeting>()
  const notebooks = new Map<string, { soul: NotebookDocument; memory: NotebookDocument }>()

  const readJson = async <T>(file: string): Promise<T> =>
    JSON.parse(await readFile(path.join(fixturesDir, file), 'utf8')) as T

  const applyEventToState = (evt: CompanyStreamEvent) => {
    if (!state) return
    if (evt.seq > state.seq) state.seq = evt.seq
    if (evt.type === 'frame') {
      for (const a of evt.actors ?? []) {
        const idx = state.actors.findIndex(x => x.botId === a.botId)
        if (idx >= 0) state.actors[idx] = structuredClone(a)
        else state.actors.push(structuredClone(a))
      }
      for (const r of evt.robots ?? []) {
        const idx = state.robots.findIndex(x => x.id === r.id)
        if (idx >= 0) state.robots[idx] = structuredClone(r)
        else state.robots.push(structuredClone(r))
      }
      if (evt.gone?.length) {
        const goneSet = new Set(evt.gone)
        state.robots = state.robots.filter(r => !goneSet.has(r.id))
      }
    } else if (evt.type === 'tasks') {
      for (const t of evt.tasks) {
        const idx = state.tasks.findIndex(x => x.taskId === t.taskId)
        if (idx >= 0) state.tasks[idx] = structuredClone(t)
        else state.tasks.push(structuredClone(t))
      }
      if (evt.goneTasks?.length) {
        const goneSet = new Set(evt.goneTasks)
        state.tasks = state.tasks.filter(t => !goneSet.has(t.taskId))
      }
      if (evt.recentCompleted) {
        state.recentCompleted = structuredClone(evt.recentCompleted)
      }
    } else if (evt.type === 'queue') {
      state.queue = structuredClone(evt.queue)
      state.capacity = structuredClone(evt.capacity)
    } else if (evt.type === 'roster') {
      state.roster = structuredClone(evt.roster)
      state.layout = structuredClone(evt.layout)
      if (evt.config) state.config = structuredClone(evt.config)
      if (evt.projects) state.projects = structuredClone(evt.projects)
      if (evt.secretary) state.secretary = structuredClone(evt.secretary)
    } else if (evt.type === 'soul') {
      state.recentSoul = [structuredClone(evt.event), ...state.recentSoul].slice(0, 5)
    } else if (evt.type === 'meeting') {
      const idx = state.meetings.findIndex(m => m.id === evt.meeting.id)
      if (idx >= 0) state.meetings[idx] = structuredClone(evt.meeting)
      else state.meetings.unshift(structuredClone(evt.meeting))
    }
  }

  const ensureInit = async (): Promise<CompanyRuntimeSnapshot> => {
    if (state) return state
    if (initPromise) return initPromise
    initPromise = (async () => {
      const isLarge = process.env.IIPARK_COMPANY_MOCK_LARGE === '1'
      const file = isLarge ? 'company-snapshot-large.json' : 'company-snapshot.json'
      const snap = await readJson<CompanyRuntimeSnapshot>(file)
      snap.config.bossAvatar = resolveBossAvatar(snap.config.bossAvatar)
      snap.spaceKey = spaceKey
      snap.recentCompleted ??= []
      snap.meetings ??= []
      ensurePublicRooms(snap.layout.rooms, new Date().toISOString())
      for (const meeting of snap.meetings) meeting.roomId = meeting.archived ? null : MEETING_ROOM_ID
      const nextState = structuredClone(snap)

      // The same employee is on both rosters so the preview can show tab changes.
      const activeEmployees = nextState.roster.filter(r => !r.retired)
      if (nextState.meetings.length === 0 && activeEmployees.length >= 3) {
        const now = new Date().toISOString()
        const [e0, e1, e2] = activeEmployees as [typeof activeEmployees[0], typeof activeEmployees[0], typeof activeEmployees[0]]
        const m1Id = 'mtg-mock-1'
        const m2Id = 'mtg-mock-2'
        const m1: Meeting = {
          schemaVersion: COMPANY_SCHEMA,
          id: m1Id,
          roomId: MEETING_ROOM_ID,
          topic: '会议室与参会动线评审',
          agenda: '核对会议切换与参会动线',
          status: 'active',
          participantIds: [e0.botId, e1.botId],
          projectIds: nextState.projects[0] ? [nextState.projects[0].id] : [],
          hostId: e0.botId,
          activeSpeakerIds: [e1.botId],
          queuedSpeakerIds: [],
          hopCount: 2,
          maxAutoHops: 8,
          autoPausedReason: null,
          messages: [
            {
              id: 'mmsg-mock-1',
              senderId: e0.botId,
              senderRole: 'employee',
              senderName: e0.name,
              text: `@${e1.name} 两场会议共用一间会议室，你那边座位安排有顾虑吗？`,
              mentions: [e1.botId],
              at: now
            }
          ],
          linkedTaskIds: [],
          createdAt: now,
          updatedAt: now
        }
        meetings.set(m1.id, m1)
        const m2: Meeting = {
          schemaVersion: COMPANY_SCHEMA,
          id: m2Id,
          roomId: MEETING_ROOM_ID,
          topic: '发布前回归清单核对',
          status: 'paused',
          participantIds: [e0.botId, e2.botId],
          projectIds: [],
          hostId: e0.botId,
          activeSpeakerIds: [],
          queuedSpeakerIds: [],
          hopCount: 1,
          maxAutoHops: 8,
          autoPausedReason: null,
          messages: [
            {
              id: 'mmsg-mock-2',
              senderId: e2.botId,
              senderRole: 'employee',
              senderName: e2.name,
              text: `@${e0.name} 已复测会议标签切换，边界用例全绿。`,
              mentions: [e0.botId],
              at: now
            }
          ],
          linkedTaskIds: [],
          createdAt: now,
          updatedAt: now
        }
        meetings.set(m2.id, m2)
        nextState.meetings = Array.from(meetings.values()).map(summarizeMockMeeting)
      }

      const secFixture = await readJson<{ threads?: SecretaryThread[] }>('company-secretary-thread.json').catch(() => null)
      for (const thread of secFixture?.threads ?? []) {
        threads.set(thread.id, structuredClone(thread))
      }
      refreshThreadsSummary(nextState)

      checkMockSpace(nextState.layout.rooms, nextState.config)
      state = nextState
      mockSeq = state.seq

      if (!streamReplayed && broadcast) {
        streamReplayed = true
        void readFile(path.join(fixturesDir, 'company-stream.jsonl'), 'utf8')
          .then(raw => {
            const lines = raw.split('\n').map(l => l.trim()).filter(Boolean)
            let prevRawSeq = 12
            const replayable: { evt: CompanyStreamEvent; delta: number }[] = []
            for (const line of lines) {
              try {
                const parsed = JSON.parse(line) as CompanyStreamEvent
                if (parsed.seq <= prevRawSeq) continue
                const delta = Math.max(1, parsed.seq - prevRawSeq)
                prevRawSeq = parsed.seq
                replayable.push({ evt: parsed, delta })
              } catch { /* ignore malformed line */ }
            }
            replayable.forEach(({ evt: parsed, delta }, idx) => {
              const timer = setTimeout(() => {
                if (!state) return
                const evt = structuredClone(parsed)
                evt.spaceKey = spaceKey
                mockSeq += delta
                evt.seq = mockSeq
                if (evt.type === 'roster') {
                  if (!evt.roster.length) evt.roster = structuredClone(state.roster)
                  if (!evt.layout.rooms.length) evt.layout = structuredClone(state.layout)
                }
                applyEventToState(evt)
                broadcast(evt)
              }, 300 + idx * 250)
              timer.unref?.()
            })
          })
          .catch(() => undefined)
      }
      return state
    })().finally(() => {
      initPromise = null
    })
    return initPromise
  }

  const nextSeq = (snap: CompanyRuntimeSnapshot): number => {
    mockSeq = Math.max(mockSeq, snap.seq) + 1
    snap.seq = mockSeq
    return mockSeq
  }

  let mockIdSeq = 0
  const nextMockId = (prefix: string): string => `${prefix}-${++mockIdSeq}-${randomUUID().slice(0, 8)}`

  const emitMock = (evt: CompanyStreamEvent) => {
    applyEventToState(evt)
    broadcast?.(evt)
  }

  const editMockProfile: MockProfileEdit = (snap, patch, customize) => {
    const member = snap.roster.find(person => person.botId === patch.botId)
    if (!member) throw new Error('Employee not found.')
    if (patch.name) member.name = patch.name
    if (patch.title) member.title = patch.title
    if (patch.purpose !== undefined) member.purpose = patch.purpose
    if (patch.config !== undefined) member.config = patch.config ?? undefined
    customize?.(member)
    emitMock({
      type: 'roster', spaceKey, seq: nextSeq(snap), roster: structuredClone(snap.roster),
      layout: structuredClone(snap.layout), config: structuredClone(snap.config)
    })
    return { ok: true, botId: patch.botId }
  }
  const extensionCommand = createMockCommands(spaceKey, () => state, emitMock, nextSeq, editMockProfile)
  const getOrLoadNotebook = async (botId: string) => {
    let nb = notebooks.get(botId)
    if (!nb) {
      type FixtureNote<T> = Omit<NotebookDocument, 'markdown'> & { entries: T[] }
      const fixture = await readJson<{
        soul: FixtureNote<SoulEntry>
        memory: FixtureNote<MemoryEntry>
      }>('company-notebook.json')
      const { entries: soulEntries, ...soul } = fixture.soul
      const { entries: memoryEntries, ...memory } = fixture.memory
      const soulMarkdown = serializeSoulMarkdown(soulEntries)
      const memoryMarkdown = serializeMemoryMarkdown(memoryEntries)
      nb = {
        soul: { ...soul, markdown: soulMarkdown, bytes: utf8Bytes(soulMarkdown) },
        memory: { ...memory, markdown: memoryMarkdown, bytes: utf8Bytes(memoryMarkdown) }
      }
      notebooks.set(botId, nb)
    }
    return nb
  }

  const refreshThreadsSummary = (snap: CompanyRuntimeSnapshot) => {
    snap.threads = Array.from(threads.values())
      .filter(t => !t.archived)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(summarizeMockThread)
  }

  const addEmployee = (
    snap: CompanyRuntimeSnapshot,
    member: Pick<RosterEntry, 'name' | 'title' | 'avatar' | 'persona' | 'purpose' | 'config' | 'preset'>,
    markdown = ''
  ) => {
    checkMockSpace(snap.layout.rooms, snap.config, 1)
    const botId = nextMockId('mock-bot')
    const studioId = `s${String(snap.layout.rooms.length + 1).padStart(3, '0')}`
    const soul = { markdown, bytes: utf8Bytes(markdown), sha: nextMockId('mock-sha'), history: [] }
    const memory = { markdown: EMPTY_MEMORY_MD, bytes: utf8Bytes(EMPTY_MEMORY_MD), sha: nextMockId('mock-sha'), history: [] }
    notebooks.set(botId, { soul, memory })
    snap.layout.rooms.push({
      id: studioId, kind: 'studio', status: 'active', order: snap.layout.rooms.length + 1,
      botId, createdAt: new Date().toISOString()
    })
    const preset = COMPANY_PRESETS.find(p => p.id === member.preset)
    snap.roster.push({
      ...structuredClone(member), botId, studioId, retired: false,
      deskProps: preset?.deskProps.map(p => ({ ...p })) ?? [],
      ...(member.config && { agentType: member.config.agentType, modelId: member.config.modelId }),
      stats: { praised: 0, revised: 0, delivered: 0 },
      soulBytes: soul.bytes, memoryBytes: memory.bytes, ...mockHireFields()
    })
    emitMock({
      type: 'roster', spaceKey, seq: nextSeq(snap), roster: structuredClone(snap.roster),
      config: structuredClone(snap.config), layout: structuredClone(snap.layout)
    })
    return botId
  }

  const interview = (snap: CompanyRuntimeSnapshot, thread: SecretaryThread, request: string, input?: InterviewInput) => {
    const previous = thread.cards.find(card => card.id === thread.recruitment?.cardId)
    const now = new Date().toISOString()
    if (previous) {
      previous.status = 'dismissed'
      previous.settledAt = now
    }
    const current = { request, stage: 'interviewing' as const, cardId: previous?.id, ...input?.fields }
    const plan = interviewPlan(current, previous?.action, { zh: true, mock: true })
    thread.recruitment = current
    thread.updatedAt = now
    const boss = { id: nextMockId('smsg-boss'), role: 'boss' as const, text: input?.message || (previous ? '再找一位' : request), at: now }
    thread.messages.push(boss)
    refreshThreadsSummary(snap)
    emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread) })
    // Leave time for the campus interview, then issue the secretary's own message.
    setTimeout(() => {
      if (thread.archived || thread.recruitment !== current) return
      const index = thread.cards.length
      const avatar = mockCandidateAvatar(index)
      const at = new Date().toISOString()
      const action: Extract<SecretaryCard['action'], { kind: 'hire_proposal' }> = plan.proposal ? { ...plan.proposal, avatar } : {
        kind: 'hire_proposal', name: ['星橙', '薄荷', '紫苏', '小柚'][index % 4],
        title: '体验设计师', purpose: '找出界面上影响使用的细节并提出调整建议。',
        candidate: {
          persona: { age: 25 + index % 4, gender: 'female', personality: '细心，喜欢亲自试过再下结论。' },
          introduction: '我会先当个新用户，把自己卡住的地方截图给你看。'
        },
        reason: '她会边操作边记录，能帮你找出界面上容易卡住的地方。',
        soulSeed: [{ text: '先走完用户的实际操作，再给出建议。' }], avatar, config: null
      }
      const card: SecretaryCard = { id: nextMockId('scard'), action, status: 'pending', createdAt: at }
      const message = {
        id: nextMockId('smsg-sec'), role: 'secretary' as const, cardId: card.id, at,
        text: plan.reply ?? `老板，${action.name}通过初筛了。要录用吗？`
      }
      prepareFirstTitle(thread, request, message.text)
      thread.recruitment = { request, stage: 'ready', cardId: card.id }
      thread.cards.push(card)
      thread.messages.push(message)
      thread.updatedAt = at
      refreshThreadsSummary(snap)
      emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread), message, card })
    }, 6000).unref()
    return { ok: true as const, threadId: thread.id }
  }

  const refreshMeetingsSummary = (snap: CompanyRuntimeSnapshot) => {
    const all = Array.from(meetings.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    snap.meetings = [
      ...all.filter(m => !m.archived),
      ...all.filter(m => m.archived).slice(0, 10)
    ].map(summarizeMockMeeting)
  }

  return {
    async snapshot(): Promise<CompanyRuntimeSnapshot> {
      const snap = await ensureInit()
      return structuredClone(snap)
    },

    async command(cmd: CompanyQuery): Promise<CompanyCommandResult> {
      const snap = await ensureInit()
      const now = new Date().toISOString()

      switch (cmd.action) {
        case 'presence': {
          if (!cmd.visible) return { ok: true }
          const { seq, actors, robots } = snap
          return { ok: true, frame: structuredClone({ spaceKey, seq, actors, robots }) }
        }
        case 'set_employee_defaults':
          return editMockProfile(snap, { botId: cmd.botId }, member => {
            const { config, inheritedPermissionMode } = 'model' in cmd ? employeeModelSettings(member, cmd.model) : cmd
            member.config = config ?? undefined
            member.inheritedPermissionMode = inheritedPermissionMode
            if (!('model' in cmd)) {
              member.workerConfig = cmd.workerConfig ?? undefined
              if (cmd.chatAutoArchiveDays !== undefined) member.chatAutoArchiveDays = cmd.chatAutoArchiveDays
            }
            member.agentType = config?.agentType
            member.modelId = config?.modelId
          })
        case 'soul': {
          const nb = await getOrLoadNotebook(cmd.botId)
          return { ok: true, botId: cmd.botId, soul: structuredClone(nb.soul), memory: structuredClone(nb.memory) }
        }
        case 'edit_soul':
        case 'edit_memory': {
          const nb = await getOrLoadNotebook(cmd.botId)
          const target = cmd.action === 'edit_soul' ? 'soul' : 'memory'
          const current = nb[target]
          if (cmd.baseSha !== current.sha) throw new Error('Conflict: notebook has changed since last load.')
          const patchId = nextMockId('manual')
          const afterSha = nextMockId('mock-sha')
          nb[target] = {
            markdown: cmd.markdown,
            bytes: utf8Bytes(cmd.markdown),
            history: [
              { file: `${target}-${++mockIdSeq}__${patchId}.md`, at: now, patchId, source: 'manual' as const, beforeSha: current.sha, afterSha },
              ...current.history
            ].slice(0, 10),
            sha: afterSha
          }
          return { ok: true, botId: cmd.botId, soul: structuredClone(nb.soul), memory: structuredClone(nb.memory) }
        }
        case 'undo_note': {
          const nb = await getOrLoadNotebook(cmd.botId)
          return { ok: true, botId: cmd.botId, soul: structuredClone(nb.soul), memory: structuredClone(nb.memory) }
        }
        case 'undo_feedback':
          throw new Error('预览数据没有可撤销的评价。')
        case 'set_ui': {
          if (cmd.ui) Object.assign(snap.config.ui, cmd.ui)
          if (cmd.bossStyle) snap.config.bossStyle = cmd.bossStyle
          if (cmd.bossName) snap.config.bossName = cmd.bossName
          applyMockPreferences(snap.config, cmd)
          if (cmd.name) snap.config.name = cmd.name
          emitMock({
            type: 'roster',
            spaceKey,
            seq: nextSeq(snap),
            roster: structuredClone(snap.roster),
            layout: structuredClone(snap.layout),
            config: structuredClone(snap.config)
          })
          return { ok: true }
        }
        case 'confirm_quick_hire': {
          const { id, name, avatar } = cmd.candidate
          const botId = quickHires.get(id) ?? addEmployee(snap, { name, avatar, title: '新员工' })
          quickHires.set(id, botId)
          return { ok: true, botId }
        }
        case 'hire': {
          const preset = COMPANY_PRESETS.find(p => p.id === cmd.preset) ?? COMPANY_PRESETS[0]
          const markdown = cmd.soulMarkdown ?? (cmd.preset ? serializeSoulMarkdown(preset.soulSeed) : '')
          const botId = addEmployee(snap, {
            name: cmd.name?.trim() || preset.name.zh,
            title: cmd.title?.trim() || preset.title.zh,
            purpose: cmd.purpose?.trim() || preset.purpose.zh,
            avatar: cmd.avatar ?? preset.avatar, preset: preset.id, config: cmd.config ?? undefined
          }, markdown)
          return { ok: true, botId, ...mockHireResult(cmd) }
        }
        case 'retire': {
          const member = snap.roster.find(r => r.botId === cmd.botId)
          if (!member) throw new Error('Employee not found.')
          member.retired = true
          const room = snap.layout.rooms.find(r => r.botId === cmd.botId)
          if (room) {
            room.status = 'vacant'
            room.botId = null
          }
          member.studioId = null
          emitMock({
            type: 'roster',
            spaceKey,
            seq: nextSeq(snap),
            roster: structuredClone(snap.roster),
            layout: structuredClone(snap.layout)
          })
          return { ok: true, botId: cmd.botId }
        }
        case 'rehire': {
          const member = snap.roster.find(r => r.botId === cmd.botId)
          if (!member) throw new Error('Employee not found.')
          if (member.retired) checkMockSpace(snap.layout.rooms, snap.config, 1)
          member.retired = false
          const vacant = snap.layout.rooms.find(r => r.kind === 'studio' && r.status === 'vacant')
          if (vacant) {
            vacant.status = 'active'
            vacant.botId = cmd.botId
            member.studioId = vacant.id
          }
          emitMock({
            type: 'roster',
            spaceKey,
            seq: nextSeq(snap),
            roster: structuredClone(snap.roster),
            config: structuredClone(snap.config),
            layout: structuredClone(snap.layout)
          })
          return { ok: true, botId: cmd.botId }
        }
        case 'secretary_profile': {
          applySecretaryChoice(snap.secretary, cmd)
          if (cmd.name) snap.secretary.name = cmd.name
          if (cmd.title) snap.secretary.title = cmd.title
          Object.assign(snap.secretary, structuredClone(profileFields(cmd)))
          if (cmd.config !== undefined) snap.secretary.config = cmd.config
          emitMock({
            type: 'roster',
            spaceKey,
            seq: nextSeq(snap),
            roster: structuredClone(snap.roster),
            layout: structuredClone(snap.layout),
            secretary: structuredClone(snap.secretary)
          })
          return { ok: true }
        }
        case 'recruit_next':
        case 'recruit_stop': {
          const thread = threads.get(cmd.threadId)
          const current = thread?.recruitment
          if (!thread || !current || thread.archived) throw new Error('招聘已结束。')
          if (cmd.action === 'recruit_next') {
            if (current.stage === 'interviewing' || current.cardId !== cmd.cardId) throw new Error('面试状态已变化。')
            return interview(snap, thread, current.request, interviewInput(cmd))
          }
          if (current.stage === 'ready') throw new Error('当前面试已结束。')
          delete thread.recruitment
          thread.messages.push({ id: nextMockId('smsg-system'), role: 'system', text: '招聘已结束。', at: now })
          thread.updatedAt = now
          refreshThreadsSummary(snap)
          emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread) })
          return { ok: true, threadId: thread.id }
        }
        case 'recruit':
        case 'secretary_open': {
          let config = cmd.action === 'secretary_open' ? cmd.config : undefined
          if (cmd.action === 'secretary_open' && !cmd.title?.trim() && config === undefined) {
            config = lastSecretaryChoice(threads.values())?.config
            if (config && cmd.availableAgents && !cmd.availableAgents.includes(config.agentType)) config = null
            const blank = snap.threads.find(t => t.isEmpty && !t.pending && !t.recruitment && (config !== undefined || !t.config))
            if (blank) {
              const thread = threads.get(blank.id)!
              if (!sameModelSelection(thread.config, config)) {
                thread.config = config
                thread.updatedAt = now
                refreshThreadsSummary(snap)
                emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread) })
              }
              return { ok: true, threadId: blank.id, thread: structuredClone(thread) }
            }
          }
          if (snap.threads.length >= MAX_SECRETARY_THREADS) {
            throw new Error(`最多保留 ${MAX_SECRETARY_THREADS} 个秘书会话，请先删除一个会话。`)
          }
          const id = nextMockId('mock-thr')
          const thread: SecretaryThread = {
            schemaVersion: COMPANY_SCHEMA,
            id,
            ...((cmd.action === 'recruit' || !cmd.title?.trim()) && {
              awaitingFirstReply: true,
              titleKind: cmd.action === 'recruit' ? 'interview' : 'new'
            }),
            title: cmd.action === 'recruit' ? '招聘面试' : cmd.title?.trim() || '新对话',
            ...(config !== undefined ? { config } : {}),
            createdAt: now,
            updatedAt: now,
            messages: [],
            cards: [],
            linkedTaskIds: []
          }
          threads.set(id, thread)
          if (cmd.action === 'recruit') return interview(snap, thread, cmd.request.trim())
          refreshThreadsSummary(snap)
          emitMock({
            type: 'secretary',
            spaceKey,
            seq: nextSeq(snap),
            thread: summarizeMockThread(thread)
          })
          return { ok: true, threadId: id, thread: structuredClone(thread) }
        }
        case 'secretary_thread': {
          const thread = threads.get(cmd.threadId)
          if (!thread) throw new Error('Secretary thread not found.')
          return { ok: true, threadId: thread.id, thread: structuredClone(thread) }
        }
        case 'secretary_thread_config': {
          const thread = threads.get(cmd.threadId)
          if (!thread || thread.archived) throw new Error('Secretary thread not found.')
          thread.modelChoice = { order: (lastSecretaryChoice(threads.values())?.order ?? 0) + 1, config: cmd.config }
          thread.config = cmd.config
          thread.updatedAt = now
          refreshThreadsSummary(snap)
          emitMock({
            type: 'secretary',
            spaceKey,
            seq: nextSeq(snap),
            thread: summarizeMockThread(thread)
          })
          return { ok: true, threadId: thread.id, thread: structuredClone(thread) }
        }
        case 'secretary_send': {
          const thread = threads.get(cmd.threadId)
          if (!thread || thread.archived) throw new Error('Secretary thread unavailable.')
          const text = cmd.text.trim() || (cmd.attachments?.length ? '请查看附件。' : '')
          if (!text || text.length > 6000) throw new Error('Check message length.')
          const bossMsgId = nextMockId('smsg-boss')
          const bossMsg = { id: bossMsgId, role: 'boss' as const, text, at: now }
          // Preview direct sends never deliver a task. Only chat reaches a successful send here.
          if (!cmd.direct) dismissPendingDispatchPlans(thread, now)
          thread.messages.push(bossMsg)
          const secMsgId = nextMockId('smsg-sec')
          const cardId = nextMockId('scard')
          const mounts = normalizeDispatchMounts(cmd.direct?.mounts)
          const firstActive = snap.roster.find(r => !r.retired)
          let card: SecretaryCard | undefined
          if (cmd.direct) {
            card = {
              id: cardId,
              action: { kind: 'direct', botId: cmd.direct.botId, goal: text, mounts },
              status: 'confirmed',
              result: { taskIds: [] },
              createdAt: now,
              settledAt: now
            }
          } else if (firstActive) {
            card = {
              id: cardId,
              action: {
                kind: 'dispatch_plan',
                items: [
                  {
                    botId: firstActive.botId,
                    goal: text,
                    mounts: snap.projects[0] ? [{ projectId: snap.projects[0].id, access: 'write' }] : [],
                    reason: '根据当前分工推荐这位员工'
                  }
                ]
              },
              status: 'pending',
              createdAt: now
            }
          }
          if (card) thread.cards.push(card)
          const secMsg = {
            id: secMsgId,
            role: 'secretary' as const,
            text: cmd.direct ? '预览模式下不会发给员工。' : '已为你拟定派单建议，请确认后派发。',
            at: now,
            ...(card ? { cardId: card.id } : {})
          }
          thread.messages.push(secMsg)
          prepareFirstTitle(thread, text, secMsg.text)
          thread.updatedAt = now
          refreshThreadsSummary(snap)
          emitMock({
            type: 'secretary',
            spaceKey,
            seq: nextSeq(snap),
            thread: summarizeMockThread(thread),
            message: secMsg,
            ...(card ? { card } : {})
          })
          return {
            ok: true,
            threadId: thread.id,
            messageId: bossMsgId,
            ...(card ? { card: structuredClone(card) } : {}),
            ...(card?.result?.taskIds ? { taskIds: [...card.result.taskIds] } : {})
          }
        }
        case 'secretary_confirm': {
          const thread = threads.get(cmd.threadId)
          const card = thread?.cards.find(c => c.id === cmd.cardId)
          if (!thread || thread.archived || !card) throw new Error('Secretary card not found.')
          if (card.action.kind === 'dispatch_plan' && card.status !== 'pending') {
            throw new Error('This card has already been settled.')
          }
          if (card.action.kind === 'hire_proposal' && card.action.candidate) {
            if (card.status === 'confirmed') return { ok: true, threadId: thread.id, card: structuredClone(card), botId: card.result?.botId }
            if (card.status !== 'pending' || thread.recruitment?.cardId !== card.id) throw new Error('候选人已变化。')
            const { name, title, purpose, config, candidate, avatar, soulSeed } = card.action
            const botId = addEmployee(snap, {
              name, title, purpose, avatar, persona: candidate.persona, config: config ?? undefined
            }, serializeSoulMarkdown(soulSeed))
            card.status = 'confirmed'
            card.settledAt = now
            card.result = { botId, taskIds: [] }
            delete thread.recruitment
            thread.updatedAt = now
            refreshThreadsSummary(snap)
            emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread), card })
            return { ok: true, threadId: thread.id, card: structuredClone(card), botId, taskIds: [] }
          }
          if (card.action.kind === 'meeting_proposal') {
            const meetingId = card.result?.meetingId ?? nextMockId('mtg')
            if (!meetings.has(meetingId)) {
              const createdMtg: Meeting = {
                schemaVersion: COMPANY_SCHEMA,
                id: meetingId,
                roomId: MEETING_ROOM_ID,
                topic: card.action.topic,
                awaitingFirstReply: true,
                ...(card.action.agenda ? { agenda: card.action.agenda } : {}),
                status: 'active',
                participantIds: [...card.action.participantIds],
                projectIds: [...card.action.projectIds],
                hostId: card.action.participantIds[0],
                activeSpeakerIds: [],
                queuedSpeakerIds: [],
                hopCount: 0,
                maxAutoHops: 8,
                autoPausedReason: null,
                messages: [],
                linkedTaskIds: [],
                createdAt: now,
                updatedAt: now
              }
              meetings.set(meetingId, createdMtg)
              refreshMeetingsSummary(snap)
              emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(createdMtg) })
            }
            card.status = 'confirmed'
            card.settledAt = now
            card.result = { taskIds: [], meetingId, roomId: MEETING_ROOM_ID }
            thread.updatedAt = now
            refreshThreadsSummary(snap)
            emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread), card })
            return { ok: true, threadId: thread.id, card: structuredClone(card), meetingId, roomId: MEETING_ROOM_ID, taskIds: [] }
          }
          card.status = 'confirmed'
          card.settledAt = now
          card.result = { taskIds: [] }
          thread.updatedAt = now
          refreshThreadsSummary(snap)
          emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread), card })
          return { ok: true, threadId: thread.id, card: structuredClone(card), taskIds: [] }
        }
        case 'secretary_dismiss': {
          const thread = threads.get(cmd.threadId)
          const card = thread?.cards.find(c => c.id === cmd.cardId)
          if (!thread || thread.archived || !card) throw new Error('Secretary card not found.')
          if (card.status !== 'pending') throw new Error('This card has already been settled.')
          dismissSecretaryCard(thread, card, now)
          refreshThreadsSummary(snap)
          emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread), card })
          return { ok: true, threadId: thread.id, card: structuredClone(card) }
        }
        case 'secretary_archive': {
          const thread = threads.get(cmd.threadId)
          if (!thread) throw new Error('Secretary thread not found.')
          thread.archived = true
          thread.updatedAt = now
          refreshThreadsSummary(snap)
          emitMock({ type: 'secretary', spaceKey, seq: nextSeq(snap), thread: summarizeMockThread(thread) })
          return { ok: true, threadId: thread.id }
        }
        case 'meeting_create': {
          const meetingId = nextMockId('mtg')
          const msgs: MeetingMessage[] = cmd.openingPrompt?.trim()
            ? [
                {
                  id: nextMockId('mmsg'),
                  senderId: BOSS_ID,
                  senderRole: 'boss',
                  senderName: snap.config.bossName,
                  text: cmd.openingPrompt.trim(),
                  mentions: [],
                  at: now
                }
              ]
            : []
          const meeting: Meeting = {
            schemaVersion: COMPANY_SCHEMA,
            id: meetingId,
            roomId: MEETING_ROOM_ID,
            topic: cmd.topic.trim(),
            awaitingFirstReply: true,
            ...(cmd.agenda?.trim() ? { agenda: cmd.agenda.trim() } : {}),
            status: cmd.autoStart === false ? 'paused' : 'active',
            participantIds: [...cmd.participantIds],
            projectIds: [...(cmd.projectIds ?? [])],
            hostId: cmd.hostId ?? cmd.participantIds[0],
            activeSpeakerIds: [],
            queuedSpeakerIds: [],
            hopCount: 0,
            maxAutoHops: cmd.maxAutoHops ?? 8,
            autoPausedReason: null,
            messages: msgs,
            linkedTaskIds: [],
            createdAt: now,
            updatedAt: now
          }
          meetings.set(meetingId, meeting)
          refreshMeetingsSummary(snap)
          emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(meeting), message: msgs[0] })
          return { ok: true, meetingId, roomId: MEETING_ROOM_ID, meeting: structuredClone(meeting), meetings: structuredClone(snap.meetings) }
        }
        case 'meeting_get': {
          const meeting = meetings.get(cmd.meetingId)
          if (!meeting) throw new Error('Meeting not found.')
          return { ok: true, meetingId: meeting.id, ...(meeting.roomId ? { roomId: meeting.roomId } : {}), meeting: structuredClone(meeting) }
        }
        case 'meeting_send': {
          const meeting = meetings.get(cmd.meetingId)
          if (!meeting || meeting.archived) throw new Error('Meeting unavailable.')
          const bossMsg: MeetingMessage = {
            id: nextMockId('mmsg'),
            senderId: BOSS_ID,
            senderRole: 'boss',
            senderName: snap.config.bossName,
            text: cmd.text.trim(),
            mentions: [...(cmd.mentionIds ?? [])],
            at: now
          }
          meeting.messages.push(bossMsg)
          const speakerId = cmd.mentionIds?.[0] ?? meeting.participantIds[0]
          const speaker = snap.roster.find(r => r.botId === speakerId)
          const replyMsg: MeetingMessage = {
            id: nextMockId('mmsg'),
            senderId: speakerId ?? 'system',
            senderRole: speaker ? 'employee' : 'secretary',
            senderName: speaker?.name ?? snap.secretary.name,
            text: `（Mock 讨论）收到「${cmd.text.trim().slice(0, 40)}」，我来补充具体实现细节。`,
            mentions: [],
            replyToId: bossMsg.id,
            at: now
          }
          meeting.messages.push(replyMsg)
          prepareFirstTitle(meeting, cmd.text, replyMsg.text)
          meeting.hopCount = 1
          meeting.status = 'active'
          meeting.updatedAt = now
          refreshMeetingsSummary(snap)
          emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(meeting), message: replyMsg })
          return { ok: true, meetingId: meeting.id, messageId: bossMsg.id, meeting: structuredClone(meeting) }
        }
        case 'meeting_pause': {
          const meeting = meetings.get(cmd.meetingId)
          if (!meeting) throw new Error('Meeting not found.')
          meeting.status = 'paused'
          meeting.activeSpeakerIds = []
          meeting.updatedAt = now
          refreshMeetingsSummary(snap)
          emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(meeting) })
          return { ok: true, meetingId: meeting.id, meeting: structuredClone(meeting) }
        }
        case 'meeting_resume': {
          const meeting = meetings.get(cmd.meetingId)
          if (!meeting) throw new Error('Meeting not found.')
          meeting.status = 'active'
          meeting.hopCount = 0
          meeting.autoPausedReason = null
          meeting.updatedAt = now
          refreshMeetingsSummary(snap)
          emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(meeting) })
          return { ok: true, meetingId: meeting.id, meeting: structuredClone(meeting) }
        }
        case 'meeting_participants': {
          const meeting = meetings.get(cmd.meetingId)
          if (!meeting) throw new Error('Meeting not found.')
          for (const id of cmd.add ?? []) {
            if (!meeting.participantIds.includes(id)) meeting.participantIds.push(id)
          }
          if (cmd.remove?.length) {
            const rem = new Set(cmd.remove)
            meeting.participantIds = meeting.participantIds.filter(id => !rem.has(id))
          }
          meeting.updatedAt = now
          refreshMeetingsSummary(snap)
          emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(meeting) })
          return { ok: true, meetingId: meeting.id, meeting: structuredClone(meeting) }
        }
        case 'meeting_conclude': {
          const meeting = meetings.get(cmd.meetingId)
          if (!meeting) throw new Error('Meeting not found.')
          const firstEmp = meeting.participantIds.find(id => snap.roster.some(r => r.botId === id && !r.retired))
          meeting.status = 'concluded'
          meeting.activeSpeakerIds = []
          meeting.queuedSpeakerIds = []
          meeting.conclusion = {
            summary: `（Mock 结论）围绕「${meeting.topic}」达成一致。`,
            decisions: ['按最小改动落地并补齐回归单测'],
            actionItems: firstEmp
              ? [
                  {
                    id: nextMockId('act'),
                    botId: firstEmp,
                    goal: `落实会议「${meeting.topic}」达成的方案`,
                    mounts: meeting.projectIds.map(pid => ({ projectId: pid, access: 'write' as const })),
                    reason: '会议指定负责人'
                  }
                ]
              : [],
            generatedAt: now,
            generatedBy: meeting.hostId ?? 'secretary'
          }
          meeting.updatedAt = now
          refreshMeetingsSummary(snap)
          emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(meeting) })
          return { ok: true, meetingId: meeting.id, meeting: structuredClone(meeting) }
        }
        case 'meeting_dispatch':
          throw new Error('预览模式下无法向员工发送会议消息。')
        case 'meeting_archive': {
          const meeting = meetings.get(cmd.meetingId)
          if (!meeting) throw new Error('Meeting not found.')
          meeting.archived = true
          meeting.roomId = null
          meeting.activeSpeakerIds = []
          meeting.queuedSpeakerIds = []
          meeting.updatedAt = now
          refreshMeetingsSummary(snap)
          emitMock({ type: 'meeting', spaceKey, seq: nextSeq(snap), meeting: summarizeMockMeeting(meeting) })
          return { ok: true, meetingId: meeting.id, meeting: structuredClone(meeting), meetings: structuredClone(snap.meetings) }
        }
        case 'reassign_work_item':
          return { ok: true, itemId: cmd.itemId, ...(cmd.toBotId ? { botId: cmd.toBotId } : {}) }
        case 'set_look_around': {
          const emp = snap.roster.find(r => r.botId === cmd.botId)
          if (!emp) throw new Error(`Unknown mock employee: ${cmd.botId}`)
          emp.lookAround = {
            ...DEFAULT_LOOK_AROUND_CONFIG,
            ...emp.lookAround,
            ...cmd.config
          }
          emitMock({ type: 'roster', spaceKey, seq: nextSeq(snap), roster: structuredClone(snap.roster), layout: structuredClone(snap.layout) })
          return { ok: true, botId: cmd.botId, lookAround: { ...emp.lookAround } }
        }
        case 'run_look_around':
          return { ok: true, botId: cmd.botId }
        case 'start_suggestion': {
          const suggestion = snap.suggestions?.find(s => s.id === cmd.suggestionId)
          if (suggestion) {
            suggestion.status = 'started'
            suggestion.updatedAt = now
            emitMock({
              type: 'suggestions',
              spaceKey,
              seq: nextSeq(snap),
              suggestions: structuredClone(snap.suggestions ?? [])
            })
          }
          return { ok: true, suggestionId: cmd.suggestionId }
        }
        case 'dismiss_suggestion': {
          const suggestion = snap.suggestions?.find(s => s.id === cmd.suggestionId)
          if (suggestion) {
            suggestion.status = 'dismissed'
            suggestion.updatedAt = now
            emitMock({
              type: 'suggestions',
              spaceKey,
              seq: nextSeq(snap),
              suggestions: structuredClone(snap.suggestions ?? [])
            })
          }
          return { ok: true, suggestionId: cmd.suggestionId }
        }
        default: return extensionCommand(cmd, snap)
      }
    },

    async taskDetail(taskId: string): Promise<TaskDetail> {
      const snap = await ensureInit()
      const summary = snap.tasks.find(t => t.taskId === taskId) ?? snap.recentCompleted.find(t => t.taskId === taskId)
      if (!summary) throw new Error(`Unknown mock taskId: ${taskId}`)
      const taskRobots = snap.robots.filter(r => r.taskId === taskId)
      return {
        summary: structuredClone(summary),
        statusText: summary.label || summary.title,
        goal: summary.label || summary.title,
        mounts: summary.mounts.map(m => ({ ...m })),
        timeline: [{ at: summary.updatedAt, text: summary.label || summary.title, state: summary.state }],
        live: [],
        robots: taskRobots.map(r => ({
          robotId: r.id,
          source: r.source,
          title: r.title,
          state: r.state,
          ...(r.agentType ? { agentType: r.agentType } : {}),
          ...(r.readOnly !== undefined ? { readOnly: r.readOnly } : {}),
          ...(r.branch !== undefined ? { branch: r.branch } : {})
        })),
      }
    },

    async robotTrace(taskId: string, robotId: string): Promise<RobotTraceResult> {
      const snap = await ensureInit()
      const known =
        snap.tasks.some(t => t.taskId === taskId) ||
        snap.recentCompleted.some(t => t.taskId === taskId)
      if (!known) throw new Error(`Unknown mock taskId: ${taskId}`)
      const robot = snap.robots.find(r => r.taskId === taskId && r.id === robotId)
      if (!robot) throw new Error(`Unknown mock robotId: ${robotId}`)
      return {
        robotId, source: robot.source, title: robot.title, status: robot.state,
        ...(robot.agentType ? { agentType: robot.agentType } : {}),
        ...(robot.branch !== undefined ? { branch: robot.branch } : {}),
        blocks: []
      }
    }
  }
}
