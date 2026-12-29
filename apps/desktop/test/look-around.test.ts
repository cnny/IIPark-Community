import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  buildLookAroundPrompt,
  DEFAULT_LOOK_AROUND_CONFIG,
  isLookAroundDue,
  LOOK_AROUND_MAX_CONSECUTIVE_FAILURES,
  LOOK_AROUND_MAX_SUGGESTIONS_PER_RUN,
  LookAroundRunner,
  lookAroundTool,
  parseLookAroundCommand,
  parseSuggestCommand,
  suggestTool,
  type LookAroundBotContext,
  type LookAroundBotInfo,
  type LookAroundDeps
} from '../src/main/agents/look-around.js'
import {
  DEFAULT_LOOK_AROUND_CONFIG as SHARED_DEFAULT_LOOK_AROUND_CONFIG,
  type EmployeeSuggestion,
  type LookAroundConfig
} from '../src/shared/company.js'
import { OFFICE_TOOLS } from '../src/shared/employees.js'

function createTempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'iipark-look-around-test-'))
}

function emptyContext(): LookAroundBotContext {
  return {
    staleItems: [],
    openPrWatches: [],
    idleWorktrees: [],
    recentChats: []
  }
}

function createHarness(opts: {
  dir: string
  initialNow?: number
  bots?: LookAroundBotInfo[]
  busyBots?: Set<string>
  context?: LookAroundBotContext
  runInspectionTurn?: LookAroundDeps['runInspectionTurn']
  openChatWithAsk?: LookAroundDeps['openChatWithAsk']
}) {
  let currentNow = opts.initialNow ?? new Date(2026, 4, 4, 9, 0, 0).getTime() // Mon 09:00 local
  const bots = new Map<string, LookAroundBotInfo>(
    (
      opts.bots ?? [
        {
          botId: 'bot-1',
          name: 'Mina',
          title: 'Frontend Engineer',
          purpose: 'Build UI and review frontend PRs',
          lookAround: { enabled: true, interval: 'every-2h', weekdaysOnly: true }
        }
      ]
    ).map(b => [b.botId, { ...b, lookAround: b.lookAround ? { ...b.lookAround } : undefined }])
  )
  const openedChats: Array<{ spaceKey: string; botId: string; ask: string; suggestion: EmployeeSuggestion }> = []
  const changes: string[] = []
  const capturedPrompts: string[] = []

  const runner = new LookAroundRunner({
    storagePath: spaceKey => path.join(opts.dir, spaceKey, 'company', 'suggestions.json'),
    listBots: () => [...bots.values()].map(b => ({ ...b, lookAround: b.lookAround ? { ...b.lookAround } : undefined })),
    updateBotLookAround: async (_spaceKey, botId, patch) => {
      const bot = bots.get(botId)
      if (!bot) throw new Error(`Bot not found: ${botId}`)
      const next: LookAroundConfig = {
        enabled: bot.lookAround?.enabled ?? false,
        interval: bot.lookAround?.interval ?? 'twice-daily',
        weekdaysOnly: bot.lookAround?.weekdaysOnly ?? true,
        ...bot.lookAround,
        ...patch
      }
      bot.lookAround = next
      return { ...next }
    },
    isBotBusy: (_spaceKey, botId) => opts.busyBots?.has(botId) ?? false,
    collectContext: async () => opts.context ?? emptyContext(),
    runInspectionTurn: async (spaceKey, botId, prompt, suggestHandler) => {
      capturedPrompts.push(prompt)
      if (!opts.runInspectionTurn) return { ok: true }
      return opts.runInspectionTurn(spaceKey, botId, prompt, suggestHandler)
    },
    openChatWithAsk: async (spaceKey, botId, ask, suggestion) => {
      openedChats.push({ spaceKey, botId, ask, suggestion })
      if (opts.openChatWithAsk) return opts.openChatWithAsk(spaceKey, botId, ask, suggestion)
      return { sessionId: `session-for-${suggestion.id}` }
    },
    onChanged: spaceKey => changes.push(spaceKey),
    now: () => currentNow
  })

  return {
    runner,
    bots,
    openedChats,
    changes,
    capturedPrompts,
    setNow: (ms: number) => {
      currentNow = ms
    },
    advanceMs: (ms: number) => {
      currentNow += ms
    }
  }
}

test('lookAroundTool and suggestTool schemas validate inputs strictly', () => {
  assert.strictEqual(DEFAULT_LOOK_AROUND_CONFIG, SHARED_DEFAULT_LOOK_AROUND_CONFIG)
  assert.equal(lookAroundTool.name, OFFICE_TOOLS.lookAround)
  assert.equal(lookAroundTool.name, 'office_look_around')
  assert.equal(suggestTool.name, OFFICE_TOOLS.suggest)
  assert.equal(suggestTool.name, 'office_suggest')
  assert.equal('$schema' in lookAroundTool.inputSchema, false)
  assert.equal('$schema' in suggestTool.inputSchema, false)

  assert.equal(parseLookAroundCommand({ action: 'status' }).action, 'status')
  assert.equal(parseLookAroundCommand({ action: 'set', enabled: true, interval: 'mornings', weekdays_only: true }).interval, 'mornings')
  assert.throws(() => parseLookAroundCommand({ action: 'set', interval: 'every-5m' }))

  assert.equal(parseSuggestCommand({ title: 'Follow up', why: 'Stale 3d', ask: 'Please review PR' }).title, 'Follow up')
  assert.throws(() => parseSuggestCommand({ title: 'x'.repeat(121), why: 'y', ask: 'z' }))
  assert.throws(() => parseSuggestCommand({ title: 'x', why: 'y'.repeat(401), ask: 'z' }))
  assert.throws(() => parseSuggestCommand({ title: 'x', why: 'y', ask: 'z'.repeat(1001) }))
  assert.throws(() => parseSuggestCommand({ title: 'x', why: 'y', ask: 'z', link: 'not-a-url' }))
})

test('isLookAroundDue honors every-2h, every-4h, twice-daily, mornings, and weekdaysOnly', () => {
  const mon0759 = new Date(2026, 4, 4, 7, 59, 0).getTime()
  const mon0800 = new Date(2026, 4, 4, 8, 0, 0).getTime()
  const mon1000 = new Date(2026, 4, 4, 10, 0, 0).getTime()
  const mon1159 = new Date(2026, 4, 4, 11, 59, 0).getTime()
  const mon1200 = new Date(2026, 4, 4, 12, 0, 0).getTime()
  const mon1959 = new Date(2026, 4, 4, 19, 59, 0).getTime()
  const mon2000 = new Date(2026, 4, 4, 20, 0, 0).getTime()
  const tue0759 = new Date(2026, 4, 5, 7, 59, 0).getTime()
  const tue0800 = new Date(2026, 4, 5, 8, 0, 0).getTime()
  const sat1000 = new Date(2026, 4, 9, 10, 0, 0).getTime()
  const sun1000 = new Date(2026, 4, 10, 10, 0, 0).getTime()

  // Disabled never due.
  assert.equal(isLookAroundDue({ enabled: false, interval: 'every-2h' }, mon1000), false)

  // every-2h
  assert.equal(isLookAroundDue({ enabled: true, interval: 'every-2h' }, mon0800), true)
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'every-2h', lastRunAt: new Date(mon0800).toISOString() }, mon1000 - 1),
    false
  )
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'every-2h', lastRunAt: new Date(mon0800).toISOString() }, mon1000),
    true
  )

  // every-4h
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'every-4h', lastRunAt: new Date(mon0800).toISOString() }, mon1159),
    false
  )
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'every-4h', lastRunAt: new Date(mon0800).toISOString() }, mon1200),
    true
  )

  // twice-daily (12h)
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'twice-daily', lastRunAt: new Date(mon0800).toISOString() }, mon1959),
    false
  )
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'twice-daily', lastRunAt: new Date(mon0800).toISOString() }, mon2000),
    true
  )

  // mornings (>= 08:00 local, once per local day)
  assert.equal(isLookAroundDue({ enabled: true, interval: 'mornings' }, mon0759), false)
  assert.equal(isLookAroundDue({ enabled: true, interval: 'mornings' }, mon0800), true)
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'mornings', lastRunAt: new Date(mon0800).toISOString() }, mon2000),
    false
  )
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'mornings', lastRunAt: new Date(mon0800).toISOString() }, tue0759),
    false
  )
  assert.equal(
    isLookAroundDue({ enabled: true, interval: 'mornings', lastRunAt: new Date(mon0800).toISOString() }, tue0800),
    true
  )

  // weekdaysOnly
  assert.equal(isLookAroundDue({ enabled: true, interval: 'every-2h', weekdaysOnly: true }, sat1000), false)
  assert.equal(isLookAroundDue({ enabled: true, interval: 'every-2h', weekdaysOnly: true }, sun1000), false)
  assert.equal(isLookAroundDue({ enabled: true, interval: 'every-2h', weekdaysOnly: false }, sat1000), true)
  assert.equal(isLookAroundDue({ enabled: true, interval: 'every-2h', weekdaysOnly: false }, sun1000), true)
})

test('tick skips busy bots and runs due idle bots with strict read-only prompt', async () => {
  const dir = createTempDir()
  try {
    const busyBots = new Set<string>(['bot-1'])
    const h = createHarness({
      dir,
      busyBots,
      context: {
        staleItems: [
          { itemId: 'item-fresh', chatId: 'c1', title: 'Fresh task', status: 'in_progress', staleDays: 1, updatedAt: '2026-05-03T09:00:00Z' },
          { itemId: 'item-urgent', chatId: 'c1', title: 'Decision needed now', status: 'needs_you', staleDays: 0, updatedAt: '2026-05-04T08:30:00Z' },
          { itemId: 'item-stale', chatId: 'c1', title: 'Stale auth PR', status: 'waiting', staleDays: 3, updatedAt: '2026-05-01T09:00:00Z', note: 'token ghp_1234567890abcdefghijklmnopqrstuvwx12' }
        ],
        openPrWatches: [
          {
            id: 'w1', botId: 'bot-1', chatId: 'c1', itemId: 'item-stale',
            prUrl: 'https://github.com/acme/app/pull/5', ownerRepo: 'acme/app', prNumber: 5,
            attempt: 1, maxAttempts: 2, state: 'active',
            expiresAt: '2026-05-04T12:00:00Z', createdAt: '2026-05-04T08:00:00Z', updatedAt: '2026-05-04T08:00:00Z'
          }
        ],
        idleWorktrees: [{ path: '/repo/.worktrees/wt-1', branch: 'feat/old', idleDays: 4, orphaned: true }],
        recentChats: [{ chatId: 'c1', title: 'Auth cleanup', updatedAt: '2026-05-03T12:00:00Z' }]
      }
    })

    // Bot is busy -> skipped.
    await h.runner.tick('personal')
    assert.equal(h.capturedPrompts.length, 0)

    // Bot becomes idle -> runs inspection!
    busyBots.delete('bot-1')
    await h.runner.tick('personal')
    assert.equal(h.capturedPrompts.length, 1)

    const prompt = h.capturedPrompts[0]!
    assert.match(prompt, /read-only/i)
    assert.match(prompt, /MEMORY\.md/)
    assert.match(prompt, /NO_REPLY/)
    assert.match(prompt, /item-urgent/)
    assert.match(prompt, /item-stale/)
    assert.equal(prompt.includes('item-fresh'), false)
    assert.ok(prompt.indexOf('item-urgent') < prompt.indexOf('item-stale'))
    assert.match(prompt, /acme\/app#5/)
    assert.match(prompt, /orphaned/)
    assert.equal(prompt.includes('ghp_1234567890abcdefghijklmnopqrstuvwx12'), false)

    // Immediate second tick does not re-run before 2h interval elapses.
    await h.runner.tick('personal')
    assert.equal(h.capturedPrompts.length, 1)
    await h.runner.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('dedupes against open, started (7d), and dismissed (14d) suggestions and caps at 5 per run', async () => {
  const dir = createTempDir()
  try {
    let runAction: (suggest: (args: Record<string, unknown>) => Promise<unknown>) => Promise<void> = async () => {}
    const h = createHarness({
      dir,
      runInspectionTurn: async (_space, _bot, _prompt, suggestHandler) => {
        await runAction(suggestHandler)
        return { ok: true }
      }
    })

    // Run 1: Attempt 7 distinct suggestions -> hard cap at 5!
    const results: Array<Record<string, unknown>> = []
    runAction = async suggest => {
      for (let i = 1; i <= 7; i++) {
        const res = (await suggest({
          title: `Suggestion ${i}`,
          why: `Reason ${i}`,
          ask: `Please handle task ${i}`,
          item_id: `item-${i}`
        })) as Record<string, unknown>
        results.push(res)
      }
    }
    const run1 = await h.runner.runNow('personal', 'bot-1')
    assert.equal(run1.ok, true)
    assert.equal(run1.suggestionsCreated, LOOK_AROUND_MAX_SUGGESTIONS_PER_RUN)
    assert.equal(results.slice(0, 5).every(r => r.ok === true), true)
    assert.equal(results[5]!.ok, false)
    assert.equal(results[5]!.limit_reached, true)
    assert.equal(results[6]!.ok, false)

    const allOpen = h.runner.listSuggestions('personal', { botId: 'bot-1', status: 'open' })
    assert.equal(allOpen.length, 5)

    // Start Suggestion 1, Dismiss Suggestion 2, leave Suggestion 3 open.
    const s1 = allOpen.find(s => s.title === 'Suggestion 1')!
    const s2 = allOpen.find(s => s.title === 'Suggestion 2')!
    const s3 = allOpen.find(s => s.title === 'Suggestion 3')!
    const started = await h.runner.startSuggestion('personal', s1.id)
    assert.equal(started.suggestion.status, 'started')
    assert.equal(started.sessionId, `session-for-${s1.id}`)
    assert.equal(h.openedChats.length, 1)

    const dismissed = await h.runner.dismissSuggestion('personal', s2.id)
    assert.equal(dismissed.status, 'dismissed')

    // Run 2 (1 day later): prompt includes open/started/dismissed history and dedupe blocks all three!
    h.advanceMs(1 * 86_400_000)
    const dedupeResults: Array<Record<string, unknown>> = []
    runAction = async suggest => {
      dedupeResults.push((await suggest({ title: 'suggestion 1!', why: 'dup started', ask: 'ask 1' })) as Record<string, unknown>)
      dedupeResults.push((await suggest({ title: 'Reworded', why: 'dup dismissed by item', ask: 'ask 2', item_id: 'item-2' })) as Record<string, unknown>)
      dedupeResults.push((await suggest({ title: s3.title, why: 'dup open', ask: 'ask 3' })) as Record<string, unknown>)
      dedupeResults.push((await suggest({ title: 'Brand New Idea', why: 'fresh', ask: 'do fresh work' })) as Record<string, unknown>)
    }
    const run2 = await h.runner.runNow('personal', 'bot-1')
    assert.equal(run2.suggestionsCreated, 1)
    assert.equal(dedupeResults[0]!.duplicate, true)
    assert.equal(dedupeResults[1]!.duplicate, true)
    assert.equal(dedupeResults[2]!.duplicate, true)
    assert.equal(dedupeResults[3]!.ok, true)

    const prompt2 = h.capturedPrompts.at(-1)!
    assert.match(prompt2, /Suggestion 1/)
    assert.match(prompt2, /Suggestion 2/)
    assert.match(prompt2, /Suggestion 3/)

    // Advance 8 days (total 9d since start/dismiss): started (7d window) expires -> allowed; dismissed (14d) STILL blocked!
    h.advanceMs(8 * 86_400_000)
    const windowResults: Array<Record<string, unknown>> = []
    runAction = async suggest => {
      windowResults.push((await suggest({ title: 'Suggestion 1', why: 'past 7d', ask: 'ask again' })) as Record<string, unknown>)
      windowResults.push((await suggest({ title: 'Suggestion 2', why: 'still in 14d', ask: 'ask again' })) as Record<string, unknown>)
    }
    const run3 = await h.runner.runNow('personal', 'bot-1')
    assert.equal(run3.suggestionsCreated, 1)
    assert.equal(windowResults[0]!.duplicate, undefined)
    assert.equal(windowResults[1]!.duplicate, true)

    // Advance 7 more days (total 16d since dismiss): dismissed (14d window) expires -> allowed!
    h.advanceMs(7 * 86_400_000)
    runAction = async suggest => {
      await suggest({ title: 'Suggestion 2', why: 'past 14d', ask: 'ask again now' })
    }
    const run4 = await h.runner.runNow('personal', 'bot-1')
    assert.equal(run4.suggestionsCreated, 1)
    await h.runner.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('circuit breaker auto-disables after 10 consecutive failures and resets on success or re-enable', async () => {
  const dir = createTempDir()
  try {
    let shouldFail = true
    const h = createHarness({
      dir,
      runInspectionTurn: async () =>
        shouldFail
          ? { ok: false, error: 'Upstream failed with ghp_1234567890abcdefghijklmnopqrstuvwx12' }
          : { ok: true }
    })

    // 4 failures -> still enabled.
    for (let i = 1; i <= 4; i++) {
      const res = await h.runner.runNow('personal', 'bot-1')
      assert.equal(res.ok, false)
      assert.equal(h.bots.get('bot-1')!.lookAround!.consecutiveFailures, i)
      assert.equal(h.bots.get('bot-1')!.lookAround!.enabled, true)
    }

    // 1 success -> resets failure streak to 0.
    shouldFail = false
    const okRes = await h.runner.runNow('personal', 'bot-1')
    assert.equal(okRes.ok, true)
    assert.equal(h.bots.get('bot-1')!.lookAround!.consecutiveFailures, 0)
    assert.equal(h.bots.get('bot-1')!.lookAround!.turnedOffReason, undefined)

    // Now fail 10 consecutive times -> auto-disabled on #10 with redacted turnedOffReason!
    shouldFail = true
    for (let i = 1; i < LOOK_AROUND_MAX_CONSECUTIVE_FAILURES; i++) {
      await h.runner.runNow('personal', 'bot-1')
      assert.equal(h.bots.get('bot-1')!.lookAround!.enabled, true)
      assert.equal(h.bots.get('bot-1')!.lookAround!.consecutiveFailures, i)
    }
    await h.runner.runNow('personal', 'bot-1')
    const cfg = h.bots.get('bot-1')!.lookAround!
    assert.equal(cfg.enabled, false)
    assert.equal(cfg.consecutiveFailures, LOOK_AROUND_MAX_CONSECUTIVE_FAILURES)
    assert.ok(cfg.turnedOffReason)
    assert.match(cfg.turnedOffReason!, /10 consecutive failures/)
    assert.equal(cfg.turnedOffReason!.includes('ghp_1234567890abcdefghijklmnopqrstuvwx12'), false)

    // Re-enabling via office_look_around tool resets failure counter & reason.
    const setRes = await h.runner.handleToolCall(
      'personal',
      { botId: 'bot-1' },
      { action: 'set', enabled: true, interval: 'mornings', focus: 'PR hygiene' }
    )
    const updatedCfg = setRes.config as LookAroundConfig
    assert.equal(updatedCfg.enabled, true)
    assert.equal(updatedCfg.interval, 'mornings')
    assert.equal(updatedCfg.consecutiveFailures, 0)
    assert.equal(updatedCfg.turnedOffReason, undefined)
    await h.runner.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('startSuggestion rolls back on openChatWithAsk error and atomic persistence reloads cleanly', async () => {
  const dir = createTempDir()
  try {
    let failOpen = true
    const h1 = createHarness({
      dir,
      runInspectionTurn: async (_space, _bot, _prompt, suggest) => {
        await suggest({
          title: 'Clean up orphaned worktree',
          why: 'Idle for 5 days',
          ask: 'Inspect and clean up orphaned worktree wt-1',
          link: 'https://github.com/acme/app/pull/55'
        })
        return { ok: true }
      },
      openChatWithAsk: async () => {
        if (failOpen) throw new Error('Engine busy')
        return { sessionId: 'sess-opened-1' }
      }
    })

    await h1.runner.runNow('personal', 'bot-1')
    const [suggestion] = h1.runner.listSuggestions('personal')
    assert.ok(suggestion)
    assert.equal(suggestion.status, 'open')

    // Failed openChatWithAsk leaves suggestion open.
    await assert.rejects(() => h1.runner.startSuggestion('personal', suggestion.id), /Engine busy/)
    assert.equal(h1.runner.listSuggestions('personal')[0]!.status, 'open')

    // Verify atomic file permissions & no leftover tmp files.
    const companyDir = path.join(dir, 'personal', 'company')
    const filePath = path.join(companyDir, 'suggestions.json')
    const stat = statSync(filePath)
    if (process.platform !== 'win32') {
      assert.equal(stat.mode & 0o777, 0o600)
    }
    assert.deepEqual(readdirSync(companyDir).filter(f => f.includes('.tmp.')), [])
    await h1.runner.stop()

    // Reload into a brand-new LookAroundRunner instance and start the persisted suggestion!
    failOpen = false
    const h2 = createHarness({
      dir,
      openChatWithAsk: async () => ({ sessionId: 'sess-reloaded-1' })
    })
    const reloaded = h2.runner.listSuggestions('personal')
    assert.equal(reloaded.length, 1)
    assert.equal(reloaded[0]!.id, suggestion.id)

    const started = await h2.runner.startSuggestion('personal', suggestion.id)
    assert.equal(started.sessionId, 'sess-reloaded-1')
    assert.equal(started.suggestion.status, 'started')

    // Cannot start an already started suggestion again.
    await assert.rejects(() => h2.runner.startSuggestion('personal', suggestion.id), /already been started/)
    await h2.runner.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildLookAroundPrompt includes focus and respects empty state gracefully', () => {
  const prompt = buildLookAroundPrompt({
    bot: {
      botId: 'bot-1',
      name: 'Kai',
      title: 'Lead',
      purpose: 'Architecture',
      lookAround: { enabled: true, interval: 'mornings', focus: 'Check release blockers' }
    },
    context: emptyContext(),
    openSuggestions: [],
    recentlyStarted: [],
    recentlyDismissed: []
  })
  assert.match(prompt, /Check release blockers/)
  assert.match(prompt, /NO_REPLY/)
  assert.match(prompt, /- \(none\)/)
})

test('concurrent runNow for same bot does not overlap and suggestions are isolated per bot', async () => {
  const dir = createTempDir()
  try {
    let releaseTurn!: () => void
    const blocked = new Promise<void>(resolve => {
      releaseTurn = resolve
    })
    let turnStarted!: () => void
    const turnStartedPromise = new Promise<void>(resolve => {
      turnStarted = resolve
    })

    const h = createHarness({
      dir,
      bots: [
        { botId: 'bot-1', name: 'Mina', title: 'FE', purpose: 'UI', lookAround: { enabled: true, interval: 'every-2h' } },
        { botId: 'bot-2', name: 'Hazel', title: 'BE', purpose: 'API', lookAround: { enabled: true, interval: 'every-2h' } }
      ],
      runInspectionTurn: async (_space, botId, _prompt, suggest) => {
        if (botId === 'bot-1') {
          turnStarted()
          await blocked
        }
        await suggest({ title: 'Shared topic', why: 'Relevant', ask: `Check topic for ${botId}` })
        return { ok: true }
      }
    })

    const first = h.runner.runNow('personal', 'bot-1')
    await turnStartedPromise
    const overlapping = await h.runner.runNow('personal', 'bot-1')
    assert.equal(overlapping.ok, false)
    assert.equal(overlapping.skipped, 'in_flight')

    // Different bot runs independently and is not dedupe-blocked by bot-1.
    const bot2 = await h.runner.runNow('personal', 'bot-2')
    assert.equal(bot2.ok, true)
    assert.equal(bot2.suggestionsCreated, 1)

    releaseTurn()
    const bot1 = await first
    assert.equal(bot1.ok, true)
    assert.equal(bot1.suggestionsCreated, 1)
    assert.equal(h.runner.listSuggestions('personal', { botId: 'bot-1' }).length, 1)
    assert.equal(h.runner.listSuggestions('personal', { botId: 'bot-2' }).length, 1)
    await h.runner.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('#127-P3-10: queued suggestHandler call entering before turn end is rejected inside serializeSpace once finished', async () => {
  const dir = createTempDir()
  try {
    let releaseLock!: () => void
    const lockGate = new Promise<void>(resolve => {
      releaseLock = resolve
    })
    let lateSuggestPromise: Promise<unknown> | null = null

    const h = createHarness({
      dir,
      bots: [
        { botId: 'bot-1', name: 'Mina', title: 'FE', purpose: 'UI', lookAround: { enabled: true, interval: 'every-2h' } }
      ],
      runInspectionTurn: async (_space, _botId, _prompt, suggest) => {
        // Hold space lock via an in-flight startSuggestion / serializeSpace call so suggest() queues behind it
        const holdLock = (h.runner as any).serializeSpace('personal', async () => {
          await lockGate
        })
        // Fire suggest() WITHOUT awaiting it — it passes the outer `if (finished)` check and queues behind holdLock
        lateSuggestPromise = suggest({
          title: 'Late suggestion after finish',
          why: 'Queued right before turn ended',
          ask: 'Should never be persisted'
        })
        void holdLock
        return { ok: true }
      }
    })

    const res = await h.runner.runNow('personal', 'bot-1')
    assert.equal(res.ok, true)
    assert.equal(res.suggestionsCreated, 0)

    // Release space lock AFTER runInspectionTurn has already set finished = true
    releaseLock()
    assert.ok(lateSuggestPromise)
    const lateResult = (await (lateSuggestPromise as Promise<unknown>)) as { ok: boolean; error?: string }
    assert.equal(lateResult.ok, false)
    assert.match(String(lateResult.error ?? ''), /already finished/i)
    assert.equal(h.runner.listSuggestions('personal', { botId: 'bot-1' }).length, 0)
    await h.runner.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('aborted inspection turn does not increment consecutiveFailures or trip auto-disable circuit breaker', async () => {
  const dir = createTempDir()
  try {
    let mode: 'fail' | 'abort' = 'fail'
    const h = createHarness({
      dir,
      runInspectionTurn: async () =>
        mode === 'abort'
          ? { ok: false, aborted: true, error: 'Aborted on space switch' }
          : { ok: false, error: 'Upstream error' }
    })

    // Reach 9 consecutive failures (one away from auto-disable threshold of 10).
    for (let i = 1; i < LOOK_AROUND_MAX_CONSECUTIVE_FAILURES; i++) {
      const res = await h.runner.runNow('personal', 'bot-1')
      assert.equal(res.ok, false)
      assert.equal(res.aborted, undefined)
      assert.equal(h.bots.get('bot-1')!.lookAround!.consecutiveFailures, i)
      assert.equal(h.bots.get('bot-1')!.lookAround!.enabled, true)
    }

    const lastRunBeforeAbort = h.bots.get('bot-1')!.lookAround!.lastRunAt

    // Multiple aborted runs (e.g. space switches / dispose) must NOT increment consecutiveFailures or disable!
    mode = 'abort'
    for (let i = 0; i < 3; i++) {
      const res = await h.runner.runNow('personal', 'bot-1')
      assert.equal(res.ok, false)
      assert.equal(res.aborted, true)
      assert.equal(h.bots.get('bot-1')!.lookAround!.consecutiveFailures, LOOK_AROUND_MAX_CONSECUTIVE_FAILURES - 1)
      assert.equal(h.bots.get('bot-1')!.lookAround!.enabled, true)
      assert.equal(h.bots.get('bot-1')!.lookAround!.turnedOffReason, undefined)
      assert.equal(h.bots.get('bot-1')!.lookAround!.lastRunAt, lastRunBeforeAbort)
    }

    // Also verify handleToolCall('run_now') surfaces aborted: true cleanly.
    const toolRes = await h.runner.handleToolCall('personal', { botId: 'bot-1' }, { action: 'run_now' })
    assert.equal(toolRes.ok, false)
    assert.equal(toolRes.aborted, true)
    assert.equal(h.bots.get('bot-1')!.lookAround!.enabled, true)
    await h.runner.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


