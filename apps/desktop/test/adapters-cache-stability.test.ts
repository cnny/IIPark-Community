import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, type TestContext } from 'node:test'
import { AcpAgentAdapter } from '../src/main/agents/agy-adapter.js'
import { cliAccountEnv } from '../src/main/agents/agent-environment.js'
import { CodexAppServerAdapter } from '../src/main/agents/codex-adapter.js'
import { callOfficeTool, type OfficeTurnTool } from '../src/main/agents/office-turn-tools.js'
import type { AgentSendTurnParams } from '../src/main/agents/types.js'
import { browserToolName } from '../src/main/browser/commands.js'
import { MeetingService } from '../src/main/company/meeting.js'
import { SecretaryService, type SecretaryDeps } from '../src/main/company/secretary.js'
import { SECRETARY_ID, type CompanyProjectEntry, type Meeting, type SecretaryThread } from '../src/shared/company.js'
import type { SkillLibraryItem } from '../src/shared/skill-library.js'
import type { AgentStreamEvent, AppSettings, SessionUsage } from '../src/shared/types.js'

const AT = '2026-12-28T16:00:00.000Z'

function makeSkill(root: string, name: string): SkillLibraryItem {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'SKILL.md')
  writeFileSync(file, `---\nname: ${name}\ndescription: Test skill ${name}\n---\n`)
  return {
    id: `skill-${name}`,
    scope: 'employee',
    name,
    description: `Test skill ${name}`,
    path: file,
    revision: 'rev-1',
    manualOnly: false,
    hasNestedSkills: false
  }
}

function makeFakeAcpScript(root: string): string {
  const script = join(root, 'fake-acp.cjs')
  writeFileSync(
    script,
    `#!${process.execPath}
const readline = require('node:readline')
readline.createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line)
  if (msg.id === undefined) return
  if (msg.method === 'initialize') {
    console.log(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {}, fork: {}, close: {} } }
      }
    }))
    return
  }
  if (msg.method === 'session/new') {
    console.log(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'acp-sess-' + process.pid,
        modes: { currentModeId: 'default', availableModes: [{ id: 'default' }, { id: 'plan' }] }
      }
    }))
    return
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }))
})
`,
    { mode: 0o700 }
  )
  return script
}

function baseTurnParams(overrides: Partial<AgentSendTurnParams> = {}): AgentSendTurnParams {
  return {
    sessionId: 'sess-1',
    messageId: 'msg-1',
    cwd: process.cwd(),
    externalThreadId: null,
    permissionMode: 'ask',
    modelId: null,
    reasoningEffort: null,
    serviceTier: 'default',
    text: 'hello',
    mcpEnv: null,
    callbacks: {
      onEvent: () => undefined,
      onExternalThreadId: () => undefined
    },
    ...overrides
  }
}

describe('AcpAgentAdapter cache stability', () => {
  it('raises DEFAULT_MAX_RUNTIMES to 16 and exempts inMemoryThread from overflow eviction', async () => {
    const defaultAdapter = new AcpAgentAdapter()
    assert.equal((defaultAdapter as unknown as { maxRuntimes: number }).maxRuntimes, 16)

    const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { maxRuntimes: 2 })
    const closed: string[] = []
    const runtimes = (adapter as unknown as { runtimes: Map<string, Record<string, unknown>> }).runtimes
    ;(adapter as unknown as { closeSession: (id: string) => Promise<void> }).closeSession = async (id: string) => {
      closed.push(id)
      runtimes.delete(id)
    }

    const mkRt = (sessionId: string, lastUsedAt: number, inMemoryThread = false) => ({
      sessionId,
      inMemoryThread,
      initializing: false,
      activeTurn: null,
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      subagents: new Map(),
      lastUsedAt,
      client: { isAlive: true }
    })

    // venue-1 is the oldest overall, but holds an inMemoryThread so it MUST NOT be evicted.
    runtimes.set('venue-1', mkRt('venue-1', 100, true))
    runtimes.set('venue-2', mkRt('venue-2', 200, true))
    runtimes.set('ord-1', mkRt('ord-1', 300, false))
    runtimes.set('ord-2', mkRt('ord-2', 400, false))

    await (adapter as unknown as { evictOverflowIdleRuntimes: (id: string) => Promise<void> })
      .evictOverflowIdleRuntimes('ord-new')

    assert.deepEqual(closed, ['ord-1'])
    assert.equal(runtimes.has('venue-1'), true)
    assert.equal(runtimes.has('venue-2'), true)
    assert.equal(runtimes.has('ord-2'), true)

    // With 1 ordinary runtime and 2 inMemoryThread runtimes under maxRuntimes=2,
    // ordinary.length (1) <= maxRuntimes - 1 (1), so nothing more is evicted.
    await (adapter as unknown as { evictOverflowIdleRuntimes: (id: string) => Promise<void> })
      .evictOverflowIdleRuntimes('ord-new-2')
    assert.deepEqual(closed, ['ord-1'])
    assert.equal(runtimes.has('ord-2'), true)
  })

  it('keeps desiredFp stable across permissionMode, requirePlanMode, and stable browserCli.token, but respawns on token revocation/change (H4)', {
    skip: process.platform === 'win32',
    timeout: 15000
  }, async (t: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'acp-fp-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const script = makeFakeAcpScript(root)
    const workspace = join(root, 'workspace')
    mkdirSync(workspace, { recursive: true })
    const env = cliAccountEnv('claude', join(root, 'claude-home'))
    const adapter = new AcpAgentAdapter(
      () =>
        ({
          agentBinaryOverrides: { claude: script },
          agentExtraEnv: env
        }) as unknown as AppSettings,
      undefined,
      undefined,
      { kind: 'claude', resolveAgyAccountKey: () => 'acct-1' }
    )
    t.after(() => adapter.disposeAll())

    const ensureRuntime = (params: AgentSendTurnParams) =>
      (adapter as unknown as { ensureRuntime: (p: AgentSendTurnParams) => Promise<unknown> }).ensureRuntime(params)

    const baseCli = { bossChat: true as const, binDir: join(root, 'bin'), socketPath: join(root, 'b.sock'), token: 'tok-1' }
    const rt1 = await ensureRuntime(baseTurnParams({ cwd: workspace, permissionMode: 'ask', requirePlanMode: false, browserCli: baseCli }))
    // Switching permissionMode and requirePlanMode with the SAME session-stable token MUST reuse the warm process.
    const rt2 = await ensureRuntime(
      baseTurnParams({
        cwd: workspace,
        permissionMode: 'full_auto',
        requirePlanMode: false,
        browserCli: { ...baseCli, token: 'tok-1' }
      })
    )
    assert.equal(rt2, rt1)

    const rt3 = await ensureRuntime(
      baseTurnParams({
        cwd: workspace,
        permissionMode: 'plan',
        requirePlanMode: true,
        browserCli: { ...baseCli, token: 'tok-1' }
      })
    )
    assert.equal(rt3, rt1)

    // H4: Revoked/reissued browserCli.token MUST respawn so the child refreshes IIPARK_BROWSER_TOKEN.
    const rtRevoked = await ensureRuntime(
      baseTurnParams({
        cwd: workspace,
        permissionMode: 'plan',
        requirePlanMode: true,
        browserCli: { ...baseCli, token: 'tok-reissued-2' }
      })
    )
    assert.notEqual(rtRevoked, rt1)

    // Structural browserCli change (different socketPath) MUST also respawn.
    const rt4 = await ensureRuntime(
      baseTurnParams({
        cwd: workspace,
        permissionMode: 'plan',
        requirePlanMode: true,
        browserCli: { ...baseCli, socketPath: join(root, 'b2.sock'), token: 'tok-reissued-2' }
      })
    )
    assert.notEqual(rt4, rtRevoked)

    // With computerMcp attached: writable modes share runtime, while plan boundary respawns (AGT-03).
    const computerMcp = { baseUrl: 'http://127.0.0.1:1', mcpUrl: 'http://127.0.0.1:1/mcp', token: 'ctok' }
    const rtCompAsk = await ensureRuntime(
      baseTurnParams({ sessionId: 'sess-comp', cwd: workspace, permissionMode: 'ask', computerMcp })
    )
    const rtCompAuto = await ensureRuntime(
      baseTurnParams({ sessionId: 'sess-comp', cwd: workspace, permissionMode: 'full_auto', computerMcp })
    )
    assert.equal(rtCompAuto, rtCompAsk)

    const rtCompPlan = await ensureRuntime(
      baseTurnParams({ sessionId: 'sess-comp', cwd: workspace, permissionMode: 'plan', computerMcp })
    )
    assert.notEqual(rtCompPlan, rtCompAsk)
  })

  it('applyLiveConfig switches permissionMode live without clobbering appliedModelId or appliedEffort', async () => {
    const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'antigravity' })
    const rpcs: Array<{ method: string; params: Record<string, unknown> }> = []
    const rt = {
      sessionId: 'sess-live',
      employeeLocalOnly: false,
      acpSessionId: 'acp-live-1',
      cwd: process.cwd(),
      permissionMode: 'ask',
      appliedPermissionMode: 'ask',
      appliedModeId: 'default',
      appliedModelId: 'gemini-pro',
      appliedModelKey: 'gemini-pro-high',
      appliedEffort: 'high',
      options: {
        models: {
          currentModelId: 'gemini-pro-high',
          availableModels: [{ modelId: 'gemini-pro-high', name: 'Gemini Pro (High)' }]
        }
      },
      envFingerprint: 'fp',
      lastUsedAt: 0,
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          rpcs.push({ method, params })
          return {}
        }
      }
    }
    ;(adapter as unknown as { runtimes: Map<string, unknown> }).runtimes.set('sess-live', rt)

    await adapter.applyLiveConfig('sess-live', { permissionMode: 'plan' })

    assert.equal(rt.permissionMode, 'plan')
    assert.equal(rt.appliedModeId, 'plan')
    assert.equal(rt.appliedModelId, 'gemini-pro')
    assert.equal(rt.appliedEffort, 'high')
    assert.deepEqual(
      rpcs.map((r) => [r.method, r.params.modeId]),
      [['session/set_mode', 'plan']]
    )
  })

  it('skips duplicate Turn-1 systemContext when Claude session/new already delivered systemPrompt', async () => {
    const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'claude' })
    const prompts: Array<Array<{ type: string; text?: string }>> = []
    const rt = {
      sessionId: 'sess-claude',
      employeeLocalOnly: false,
      acpSessionId: 'acp-claude-1',
      cwd: process.cwd(),
      permissionMode: 'plan',
      appliedPermissionMode: 'plan',
      appliedModeId: 'plan',
      appliedModelId: null,
      appliedModelKey: null,
      appliedEffort: null,
      sessionDeliveredSystemPrompt: true,
      options: {
        modes: { currentModeId: 'plan', availableModes: [{ id: 'plan' }, { id: 'default' }] }
      },
      availableCommands: [],
      subagents: new Map(),
      subagentAliases: new Map(),
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      activeTurn: null,
      lastUsedAt: 0,
      lastTurnCompletedAt: 0,
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          if (method === 'session/prompt') {
            prompts.push(params.prompt as Array<{ type: string; text?: string }>)
            return { stopReason: 'end_turn' }
          }
          return {}
        }
      }
    }

    const promptSession = (
      adapter as unknown as {
        promptSession: (r: unknown, p: AgentSendTurnParams, id: string, fresh: boolean) => Promise<void>
      }
    ).promptSession.bind(adapter)

    // Turn 1 with sessionDeliveredSystemPrompt=true: systemContext MUST NOT be duplicated in Block 0.
    await promptSession(
      rt,
      baseTurnParams({
        sessionId: 'sess-claude',
        permissionMode: 'plan',
        systemContext: 'CLAUDE_SYSTEM_INSTRUCTIONS',
        text: 'Turn 1 prompt'
      }),
      'acp-claude-1',
      true
    )
    assert.equal(prompts.length, 1)
    assert.deepEqual(
      prompts[0]!.map((b) => b.text),
      ['Turn 1 prompt']
    )
    assert.equal(rt.sessionDeliveredSystemPrompt, false)

    // Turn 2 with reinjectSystemContext=true (not createdFresh): updated systemContext IS delivered.
    await promptSession(
      rt,
      baseTurnParams({
        sessionId: 'sess-claude',
        permissionMode: 'plan',
        systemContext: 'UPDATED_MEETING_CONTEXT',
        reinjectSystemContext: true,
        text: 'Turn 2 prompt'
      }),
      'acp-claude-1',
      false
    )
    assert.equal(prompts.length, 2)
    assert.deepEqual(
      prompts[1]!.map((b) => b.text),
      ['UPDATED_MEETING_CONTEXT', 'Turn 2 prompt']
    )

    // Non-isolated fresh Turn 1 (sessionDeliveredSystemPrompt=false): systemContext IS prepended in Block 0.
    await promptSession(
      rt,
      baseTurnParams({
        sessionId: 'sess-claude',
        permissionMode: 'plan',
        systemContext: 'NORMAL_SYSTEM_PROMPT',
        text: 'Fresh normal turn'
      }),
      'acp-claude-1',
      true
    )
    assert.equal(prompts.length, 3)
    assert.deepEqual(
      prompts[2]!.map((b) => b.text),
      ['NORMAL_SYSTEM_PROMPT', 'Fresh normal turn']
    )
  })

  it('does not emit spurious empty librarySkills reset on Turn 2, but still clears once after non-empty catalog', async (t: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'acp-lib-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const skillA = makeSkill(root, 'alpha')
    const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'antigravity' })
    const prompts: string[] = []
    const rt = {
      sessionId: 'sess-lib',
      employeeLocalOnly: false,
      acpSessionId: 'acp-lib-1',
      cwd: root,
      permissionMode: 'ask',
      appliedPermissionMode: 'ask',
      appliedModeId: 'default',
      appliedModelId: null,
      appliedModelKey: null,
      appliedEffort: null,
      libraryCatalog: undefined as string | undefined,
      options: {},
      availableCommands: [],
      subagents: new Map(),
      subagentAliases: new Map(),
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      activeTurn: null,
      lastUsedAt: 0,
      lastTurnCompletedAt: 0,
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          if (method === 'session/prompt') {
            const blocks = params.prompt as Array<{ text?: string }>
            prompts.push(blocks.map((b) => b.text ?? '').join('\n'))
            return { stopReason: 'end_turn' }
          }
          return {}
        }
      }
    }

    const promptSession = (
      adapter as unknown as {
        promptSession: (r: unknown, p: AgentSendTurnParams, id: string, fresh: boolean) => Promise<void>
      }
    ).promptSession.bind(adapter)

    // Turn 1: empty librarySkills
    await promptSession(rt, baseTurnParams({ cwd: root, librarySkills: [], text: 'T1' }), 'acp-lib-1', true)
    assert.doesNotMatch(prompts[0]!, /skill list is now empty/i)

    // Turn 2: still empty librarySkills on warm session -> MUST NOT emit reset string!
    await promptSession(rt, baseTurnParams({ cwd: root, librarySkills: [], text: 'T2' }), 'acp-lib-1', false)
    assert.doesNotMatch(prompts[1]!, /skill list is now empty/i)

    // Turn 3: non-empty librarySkills -> emits guide
    await promptSession(rt, baseTurnParams({ cwd: root, librarySkills: [skillA], text: 'T3' }), 'acp-lib-1', false)
    assert.match(prompts[2]!, /Current IIPark skills/)
    assert.match(prompts[2]!, /alpha/)

    // Turn 4: same librarySkills -> deduped
    await promptSession(rt, baseTurnParams({ cwd: root, librarySkills: [skillA], text: 'T4' }), 'acp-lib-1', false)
    assert.doesNotMatch(prompts[3]!, /Current IIPark skills/)

    // Turn 5: librarySkills cleared -> emits cleared notice ONCE
    await promptSession(rt, baseTurnParams({ cwd: root, librarySkills: [], text: 'T5' }), 'acp-lib-1', false)
    assert.match(prompts[4]!, /skill list is now empty/i)

    // Turn 6: still empty -> NOT re-emitted
    await promptSession(rt, baseTurnParams({ cwd: root, librarySkills: [], text: 'T6' }), 'acp-lib-1', false)
    assert.doesNotMatch(prompts[5]!, /skill list is now empty/i)
  })

  it('skips redundant session/set_model on employeeLocalOnly across warm turns', async () => {
    const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'antigravity' })
    const rpcs: Array<{ method: string; params: Record<string, unknown> }> = []
    const rt = {
      sessionId: 'sess-emp',
      employeeLocalOnly: true,
      acpSessionId: 'acp-emp-1',
      cwd: process.cwd(),
      permissionMode: 'plan',
      appliedPermissionMode: null as string | null,
      appliedModeId: null as string | null,
      appliedModelId: null as string | null,
      appliedModelKey: null as string | null,
      appliedEffort: null as string | null,
      envFingerprint: 'fp',
      options: {
        modes: { currentModeId: 'default', availableModes: [{ id: 'default' }, { id: 'plan' }] },
        models: {
          currentModelId: 'gemini-3-pro-low',
          availableModels: [
            { modelId: 'gemini-3-pro-low', name: 'Gemini 3 Pro (Low)' },
            { modelId: 'gemini-3-pro-medium', name: 'Gemini 3 Pro (Medium)' },
            { modelId: 'gemini-3-pro-high', name: 'Gemini 3 Pro (High)' }
          ]
        }
      },
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          rpcs.push({ method, params })
          return {}
        }
      }
    }

    const sync = (
      adapter as unknown as {
        syncAcpModeAndModel: (
          r: unknown,
          mode: AgentSendTurnParams['permissionMode'],
          modelId: string | null,
          effort: AgentSendTurnParams['reasoningEffort']
        ) => Promise<void>
      }
    ).syncAcpModeAndModel.bind(adapter)

    // Turn 1: sets mode + model once
    await sync(rt, 'plan', 'gemini-3-pro', 'medium')
    assert.deepEqual(
      rpcs.map((r) => [r.method, r.params.modeId ?? r.params.modelId]),
      [
        ['session/set_mode', 'plan'],
        ['session/set_model', 'gemini-3-pro-medium']
      ]
    )

    // Turn 2: identical mode/model/effort -> ZERO RPCs!
    rpcs.length = 0
    await sync(rt, 'plan', 'gemini-3-pro', 'medium')
    assert.deepEqual(rpcs, [])

    // Turn 3: permissionMode changes to 'ask', model/effort unchanged -> ONLY session/set_mode, ZERO session/set_model!
    await sync(rt, 'ask', 'gemini-3-pro', 'medium')
    assert.deepEqual(
      rpcs.map((r) => [r.method, r.params.modeId ?? r.params.modelId]),
      [['session/set_mode', 'default']]
    )

    // Turn 4: effort changes to 'high' -> sends session/set_model once
    rpcs.length = 0
    await sync(rt, 'ask', 'gemini-3-pro', 'high')
    assert.deepEqual(
      rpcs.map((r) => [r.method, r.params.modeId ?? r.params.modelId]),
      [['session/set_model', 'gemini-3-pro-high']]
    )

    // Turn 5: same new effort -> ZERO RPCs!
    rpcs.length = 0
    await sync(rt, 'ask', 'gemini-3-pro', 'high')
    assert.deepEqual(rpcs, [])

    // Also verify non-Antigravity employeeLocalOnly (claude) skips redundant session/set_model
    // and preserves thought_level when only permissionMode changes.
    const claudeAdapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'claude' })
    const claudeRpcs: Array<{ method: string; params: Record<string, unknown> }> = []
    const claudeRt = {
      sessionId: 'sess-emp-claude',
      employeeLocalOnly: true,
      acpSessionId: 'acp-emp-claude-1',
      cwd: process.cwd(),
      permissionMode: 'plan',
      appliedPermissionMode: null as string | null,
      appliedModeId: null as string | null,
      appliedModelId: null as string | null,
      appliedModelKey: null as string | null,
      appliedEffort: null as string | null,
      envFingerprint: 'fp',
      options: {
        modes: { currentModeId: 'default', availableModes: [{ id: 'default' }, { id: 'plan' }] },
        models: {
          currentModelId: 'claude-opus',
          availableModels: [
            { modelId: 'claude-opus', name: 'Claude Opus' },
            { modelId: 'claude-sonnet', name: 'Claude Sonnet' }
          ]
        },
        configOptions: [
          {
            id: 'thought_level',
            category: 'thought_level',
            currentValue: 'medium',
            options: [
              { value: 'low', name: 'Low' },
              { value: 'medium', name: 'Medium' },
              { value: 'high', name: 'High' }
            ]
          }
        ]
      },
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          claudeRpcs.push({ method, params })
          if (method === 'session/set_config_option') {
            claudeRt.options.configOptions[0]!.currentValue = String(params.value)
            return { configOptions: claudeRt.options.configOptions }
          }
          return {}
        }
      }
    }
    const syncClaude = (
      claudeAdapter as unknown as {
        syncAcpModeAndModel: (
          r: unknown,
          mode: AgentSendTurnParams['permissionMode'],
          modelId: string | null,
          effort: AgentSendTurnParams['reasoningEffort']
        ) => Promise<void>
      }
    ).syncAcpModeAndModel.bind(claudeAdapter)

    await syncClaude(claudeRt, 'plan', 'claude-sonnet', 'high')
    assert.deepEqual(
      claudeRpcs.map((r) => r.method),
      ['session/set_mode', 'session/set_model', 'session/set_config_option']
    )
    claudeRpcs.length = 0
    await syncClaude(claudeRt, 'plan', 'claude-sonnet', 'high')
    assert.deepEqual(claudeRpcs, [])

    await syncClaude(claudeRt, 'ask', 'claude-sonnet', 'high')
    assert.deepEqual(
      claudeRpcs.map((r) => [r.method, r.params.modeId]),
      [['session/set_mode', 'default']]
    )
    assert.equal(claudeRt.options.configOptions[0]!.currentValue, 'high')
  })
})

describe('CodexAppServerAdapter cache stability', () => {
  function makeMockCodexAdapter(
    t: TestContext,
    handler: (method: string, params: Record<string, unknown>) => Promise<unknown>,
    cwd = process.cwd()
  ) {
    const root = mkdtempSync(join(tmpdir(), 'codex-cache-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const env = cliAccountEnv('codex', join(root, 'acct'))
    mkdirSync(env.CODEX_HOME, { recursive: true })
    const adapter = new CodexAppServerAdapter(
      () => ({ agentExtraEnv: env }) as unknown as AppSettings,
      undefined,
      () => ({ codexHomeDir: env.CODEX_HOME, agyGeminiDir: join(root, 'agy'), agyAppDataDirName: 'agy' }),
      { resolveCodexAccountKey: () => 'acct-codex' }
    )
    const rt: Record<string, unknown> = {
      sessionId: 'codex-sess-1',
      inMemoryThread: false,
      accountKey: 'acct-codex',
      codexHomeDir: env.CODEX_HOME,
      threadId: null,
      threadModel: null,
      appliedEffort: undefined,
      appliedEffortModel: undefined,
      cwd,
      permissionMode: 'ask',
      modelId: null,
      reasoningEffort: null,
      serviceTier: 'default',
      runtimeFingerprint: 'fp',
      grantFingerprint: 'gfp',
      employeeLocalOnly: false,
      allowNativeMemories: false,
      hasKnowledgeMcp: false,
      hasIIParkMcp: false,
      hasBrowserMcp: false,
      hasComputerMcp: false,
      hasWorkbenchMcp: false,
      hasSubagentMcp: false,
      officeChat: false,
      envFingerprint: 'efp',
      lastUsedAt: Date.now(),
      initializing: false,
      activeTurn: null,
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      deniedForkThreadIds: new Set(),
      subagentThreads: new Map(),
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          const res = await handler(method, params)
          if (method === 'turn/start' && rt.activeTurn) {
            const active = rt.activeTurn as { resolveTurn: () => void }
            queueMicrotask(() => {
              rt.activeTurn = null
              active.resolveTurn()
            })
          }
          return res
        }
      }
    }
    ;(adapter as unknown as { ensureRuntime: () => Promise<unknown> }).ensureRuntime = async () => rt
    ;(adapter as unknown as { runtimes: Map<string, unknown> }).runtimes.set('codex-sess-1', rt)
    return { adapter, rt, root }
  }

  it('raises DEFAULT_MAX_RUNTIMES to 16', () => {
    const adapter = new CodexAppServerAdapter()
    assert.equal((adapter as unknown as { maxRuntimes: number }).maxRuntimes, 16)
  })

  it('prevents unpinnedEffort from flipping None -> low mid-session after catalog becomes ready', async (t: TestContext) => {
    let catalogReady = false
    const turnStarts: Array<Record<string, unknown>> = []
    const { adapter } = makeMockCodexAdapter(t, async (method, params) => {
      if (method === 'model/list') {
        if (!catalogReady) throw new Error('catalog unavailable')
        return {
          data: [
            {
              id: 'gpt-5.4',
              displayName: 'GPT-5.4',
              isDefault: true,
              defaultReasoningEffort: 'low',
              supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }]
            }
          ],
          nextCursor: null
        }
      }
      if (method === 'thread/start') {
        return { thread: { id: 'thr-1' }, model: 'gpt-5.4', reasoningEffort: null }
      }
      if (method === 'turn/start') {
        turnStarts.push(params)
        return { turn: { id: `turn-${turnStarts.length}` } }
      }
      return {}
    })

    // Turn 1: catalog fails -> turn/start omits effort (None)
    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-sess-1', text: 'Turn 1', reasoningEffort: null }))
    assert.equal('effort' in turnStarts[0]!, false)

    // Catalog now becomes ready with defaultEffort='low'
    catalogReady = true

    // Turn 2 on SAME thread: MUST still omit effort (no None -> low KV cache bust!)
    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-sess-1', text: 'Turn 2', reasoningEffort: null }))
    assert.equal('effort' in turnStarts[1]!, false)

    // Turn 3 with explicit effort='high': honors explicit override
    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-sess-1', text: 'Turn 3', reasoningEffort: 'high' }))
    assert.equal(turnStarts[2]!.effort, 'high')

    // Turn 4 with preserveWarmSessionMode=true and null effort: retains warm thread's 'high'
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        text: 'Turn 4',
        reasoningEffort: null,
        preserveWarmSessionMode: true
      })
    )
    assert.equal(turnStarts[3]!.effort, 'high')

    // Turn 5 directly unpins effort ('high' -> null) without calling applyLiveConfig:
    // clears appliedEffort lock and resolves catalog default 'low'.
    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-sess-1', text: 'Turn 5', reasoningEffort: null }))
    assert.equal(turnStarts[4]!.effort, 'low')

    // Turn 6 on a reset thread: new thread resolves catalog default 'low'
    await adapter.sendTurn(
      baseTurnParams({ sessionId: 'codex-sess-1', text: 'Turn 6', reasoningEffort: null, resetThread: true })
    )
    assert.equal(turnStarts[5]!.effort, 'low')
  })

  it('passes model_reasoning_effort on thread/resume and omits developerInstructions to protect Turn-1 KV prefix', async (t: TestContext) => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = []
    let failResume = false
    const { adapter, rt } = makeMockCodexAdapter(t, async (method, params) => {
      calls.push({ method, params })
      if (method === 'model/list') {
        return {
          data: [
            {
              id: 'gpt-5.4',
              displayName: 'GPT-5.4',
              isDefault: true,
              defaultReasoningEffort: 'medium',
              supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }]
            }
          ],
          nextCursor: null
        }
      }
      if (method === 'thread/resume') {
        if (failResume) throw new Error('thread not found')
        return {
          thread: { id: String(params.threadId) },
          model: 'gpt-5.4',
          reasoningEffort: (params.config as Record<string, unknown> | undefined)?.model_reasoning_effort ?? null
        }
      }
      if (method === 'thread/start') {
        return { thread: { id: 'thr-fallback' }, model: 'gpt-5.4' }
      }
      if (method === 'turn/start') {
        return { turn: { id: 'turn-1' } }
      }
      return {}
    })

    // Case 1: Cold resume with unpinned effort + officeChat + fallbackSystemContext
    // M10: thread/resume OMITS config.model_reasoning_effort when unpinned so Codex preserves its
    // persisted rollout effort, falling back to catalog default ('medium') only when resumed.reasoningEffort is null.
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        externalThreadId: 'thr-persisted',
        modelId: 'gpt-5.4',
        reasoningEffort: null,
        fallbackSystemContext: 'TURN_1_DEVELOPER_INSTRUCTIONS',
        subagentMcp: {
          officeChat: true,
          baseUrl: 'http://127.0.0.1:9',
          mcpUrl: 'http://127.0.0.1:9/mcp',
          token: 't',
          maxDepth: 1,
          currentDepth: 0
        },
        text: 'Resume follow-up'
      })
    )

    const resumeCall = calls.find((c) => c.method === 'thread/resume')
    assert.ok(resumeCall)
    assert.equal('developerInstructions' in resumeCall.params, false)
    assert.equal((resumeCall.params.config as Record<string, unknown> | undefined)?.model_reasoning_effort, undefined)
    const turnCall = calls.find((c) => c.method === 'turn/start')
    assert.equal(turnCall?.params.effort, 'medium')

    // Case 2: Resume miss falls back to thread/start, which STILL delivers fallbackSystemContext as developerInstructions.
    calls.length = 0
    rt.threadId = null
    failResume = true
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        externalThreadId: 'thr-missing',
        modelId: 'gpt-5.4',
        reasoningEffort: 'high',
        fallbackSystemContext: 'FALLBACK_DEV_INSTRUCTIONS',
        text: 'Recover turn'
      })
    )
    const missedResume = calls.find((c) => c.method === 'thread/resume')
    assert.equal((missedResume?.params.config as Record<string, unknown>)?.model_reasoning_effort, 'high')
    assert.equal('developerInstructions' in (missedResume?.params ?? {}), false)
    const fallbackStart = calls.find((c) => c.method === 'thread/start')
    assert.equal(fallbackStart?.params.developerInstructions, 'FALLBACK_DEV_INSTRUCTIONS')
    assert.equal((fallbackStart?.params.config as Record<string, unknown>)?.model_reasoning_effort, 'high')
  })

  it('preserves persisted reasoningEffort returned by thread/resume when catalog is unavailable', async (t: TestContext) => {
    const turnStarts: Array<Record<string, unknown>> = []
    const { adapter } = makeMockCodexAdapter(t, async (method, params) => {
      if (method === 'model/list') throw new Error('catalog offline')
      if (method === 'thread/resume') {
        return { thread: { id: String(params.threadId) }, model: 'gpt-5.4', reasoningEffort: 'high' }
      }
      if (method === 'turn/start') {
        turnStarts.push(params)
        return { turn: { id: 'turn-1' } }
      }
      return {}
    })
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        externalThreadId: 'thr-high',
        modelId: 'gpt-5.4',
        reasoningEffort: null,
        text: 'Continue high-effort thread'
      })
    )
    assert.equal(turnStarts[0]?.effort, 'high')
  })

  it('does not emit spurious empty librarySkills reset on Turn 2 for Codex, but still clears once after non-empty catalog', async (t: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'codex-lib-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const skillA = makeSkill(root, 'beta')
    const inputs: string[] = []
    const { adapter } = makeMockCodexAdapter(
      t,
      async (method, params) => {
        if (method === 'skills/extraRoots/set') return {}
        if (method === 'model/list') return { data: [], nextCursor: null }
        if (method === 'thread/start') return { thread: { id: 'thr-lib' }, model: 'gpt-5.4' }
        if (method === 'turn/start') {
          const items = params.input as Array<{ text?: string }>
          inputs.push(items.map((item) => item.text ?? '').join('\n'))
          return { turn: { id: `turn-${inputs.length}` } }
        }
        return {}
      },
      root
    )

    // Turn 1: empty librarySkills
    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-sess-1', cwd: root, librarySkills: [], text: 'T1' }))
    assert.doesNotMatch(inputs[0]!, /skill list is now empty/i)

    // Turn 2: externalThreadId present + empty librarySkills -> MUST NOT emit cleared notice!
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        cwd: root,
        externalThreadId: 'thr-lib',
        librarySkills: [],
        text: 'T2'
      })
    )
    assert.doesNotMatch(inputs[1]!, /skill list is now empty/i)

    // Turn 3: add skill -> emits catalog
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        cwd: root,
        externalThreadId: 'thr-lib',
        librarySkills: [skillA],
        text: 'T3'
      })
    )
    assert.match(inputs[2]!, /Current IIPark skills/)
    assert.match(inputs[2]!, /beta/)

    // Turn 4: same skill -> deduped
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        cwd: root,
        externalThreadId: 'thr-lib',
        librarySkills: [skillA],
        text: 'T4'
      })
    )
    assert.doesNotMatch(inputs[3]!, /Current IIPark skills/)

    // Turn 5: cleared -> emits reset notice ONCE
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        cwd: root,
        externalThreadId: 'thr-lib',
        librarySkills: [],
        text: 'T5'
      })
    )
    assert.match(inputs[4]!, /skill list is now empty/i)

    // Turn 6: still empty -> NOT re-emitted
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-sess-1',
        cwd: root,
        externalThreadId: 'thr-lib',
        librarySkills: [],
        text: 'T6'
      })
    )
    assert.doesNotMatch(inputs[5]!, /skill list is now empty/i)
  })
})

describe('SecretaryService buildSituationSummary stability', () => {
  it('keeps employees and projects in deterministic order across different queryHints so situation hits unchanged dedup', async (t: TestContext) => {
    const threads = new Map<string, SecretaryThread>()
    const prompts: Array<Record<string, unknown>> = []
    let usedJobs = 1
    // Intentionally supply roster & projects in unsorted order to verify deterministic sorting.
    const roster = [
      { botId: 'bot-b', name: '小栀', title: '前端', retired: false },
      { botId: 'bot-a', name: '阿舟', title: '后端', retired: false }
    ]
    const projects: CompanyProjectEntry[] = [
      {
        id: 'proj-z',
        name: 'Zulu',
        folderPath: null,
        color: '#111111',
        icon: 'folder',
        instructions: '',
        archived: false,
        pinned: false,
        createdAt: AT,
        updatedAt: AT
      },
      {
        id: 'proj-a',
        name: 'Alpha',
        folderPath: null,
        color: '#222222',
        icon: 'folder',
        instructions: '',
        archived: false,
        pinned: false,
        createdAt: AT,
        updatedAt: AT
      }
    ]

    const service = new SecretaryService({
      spaceKey: 'personal',
      zh: () => true,
      autoTitleEnabled: () => false,
      threadStore: {
        listSecretaryThreads: async () => structuredClone([...threads.values()]),
        readSecretaryThread: async (id) => structuredClone(threads.get(id) ?? null),
        writeSecretaryThread: async (thread) => {
          threads.set(thread.id, structuredClone(thread))
        }
      },
      getTasks: () => [],
      getQueue: () => [],
      listProjects: () => projects,
      listRoster: () => roster,
      getCapacity: () => ({ jobs: { used: usedJobs, max: 4 }, workers: { used: 0, max: 4 } }),
      getSecretaryProfile: () =>
        ({
          name: 'Linxi',
          config: { agentType: 'antigravity', modelId: 'gemini-neon', serviceTier: 'default', reasoningEffort: 'medium' }
        }) as ReturnType<SecretaryDeps['getSecretaryProfile']>,
      onEvent: () => undefined,
      saveSecretaryProfile: () => assert.fail('unexpected profile save'),
      hire: async () => assert.fail('unexpected hire'),
      delegate: async () => assert.fail('unexpected delegate'),
      runFastUtilityTurn: async (input) => {
        const activePrompt = input.review?.office?.previous?.externalThreadId ? input.review.office.resumePrompt : input.prompt
        prompts.push(JSON.parse(activePrompt) as Record<string, unknown>)
        return {
          ok: true,
          text: '收到。',
          agentType: 'antigravity',
          modelId: 'gemini-neon',
          reasoningEffort: 'medium',
          latencyMs: 1,
          office: {
            agentType: 'antigravity',
            modelId: 'gemini-neon',
            threadAccountId: 'acct-1',
            externalThreadId: 'ext-sec-1'
          }
        }
      }
    })
    t.after(() => service.dispose())

    const { threadId } = await service.openThread({ title: '稳定性测试' })

    // Turn 1: mentions 阿舟 and Alpha -> full situation delivered in deterministic ID order
    await service.sendMessage({ threadId, text: '让阿舟看下 Alpha' })
    await service.waitIdle()
    const p1 = prompts[0]!
    const sit1 = p1.situation as { employees: Array<{ botId: string }>; projects: Array<{ id: string }> }
    assert.ok(sit1)
    assert.deepEqual(
      sit1.employees.map((e) => e.botId),
      ['bot-a', 'bot-b']
    )
    assert.deepEqual(
      sit1.projects.map((p) => p.id),
      ['proj-a', 'proj-z']
    )

    // Turn 2: mentions 小栀 and Zulu -> situation MUST hit unchanged dedup (omitted from payload!)
    await service.sendMessage({ threadId, text: '小栀呢？顺便看下 Zulu' })
    await service.waitIdle()
    const p2 = prompts[1]!
    assert.equal(p2.situation, undefined)
    assert.ok(Array.isArray(p2.unchanged) && p2.unchanged.includes('situation'))

    // Turn 3: mentions neither -> situation STILL hits unchanged dedup!
    await service.sendMessage({ threadId, text: '继续' })
    await service.waitIdle()
    const p3 = prompts[2]!
    assert.equal(p3.situation, undefined)
    assert.ok(Array.isArray(p3.unchanged) && p3.unchanged.includes('situation'))

    // Turn 4: real state change (capacity jobs.used changes) -> situation IS re-sent in stable order
    usedJobs = 2
    await service.sendMessage({ threadId, text: '现在负载呢？' })
    await service.waitIdle()
    const p4 = prompts[3]!
    const sit4 = p4.situation as {
      capacity: { jobs: { used: number } }
      employees: Array<{ botId: string }>
      projects: Array<{ id: string }>
    }
    assert.ok(sit4)
    assert.equal(sit4.capacity.jobs.used, 2)
    assert.deepEqual(
      sit4.employees.map((e) => e.botId),
      ['bot-a', 'bot-b']
    )
    assert.deepEqual(
      sit4.projects.map((p) => p.id),
      ['proj-a', 'proj-z']
    )
  })

  it('H12: protects queryHint-matched tail employees and projects only when overflow truncation runs, keeping deterministic order', async (t: TestContext) => {
    const threads = new Map<string, SecretaryThread>()
    const prompts: Array<Record<string, unknown>> = []
    // Create 60 employees and 40 projects so JSON exceeds MAX_SITUATION_BYTES (6000B) and triggers dropping.
    const roster = Array.from({ length: 60 }, (_, idx) => {
      const n = String(idx + 1).padStart(2, '0')
      return {
        botId: `bot-${n}`,
        name: n === '60' ? '小栀尾号' : `Employee ${n} Extra Long Display Label`,
        title: n === '60' ? '架构师' : `Senior Specialist Role ${n}`,
        purpose: 'A detailed description of ongoing responsibilities across multiple teams and repositories.',
        retired: false
      }
    })
    const projects: CompanyProjectEntry[] = Array.from({ length: 40 }, (_, idx) => {
      const n = String(idx + 1).padStart(2, '0')
      return {
        id: `proj-${n}`,
        name: n === '40' ? 'ZuluTarget' : `Project Number ${n} Platform`,
        description: 'Long project description covering architecture, milestones, and release coordination.',
        folderPath: null,
        color: '#111111',
        icon: 'folder',
        instructions: '',
        archived: false,
        pinned: false,
        createdAt: AT,
        updatedAt: AT
      }
    })

    const service = new SecretaryService({
      spaceKey: 'personal',
      zh: () => true,
      autoTitleEnabled: () => false,
      threadStore: {
        listSecretaryThreads: async () => structuredClone([...threads.values()]),
        readSecretaryThread: async (id) => structuredClone(threads.get(id) ?? null),
        writeSecretaryThread: async (thread) => {
          threads.set(thread.id, structuredClone(thread))
        }
      },
      getTasks: () => [],
      getQueue: () => [],
      listProjects: () => projects,
      listRoster: () => roster,
      getCapacity: () => ({ jobs: { used: 0, max: 4 }, workers: { used: 0, max: 4 } }),
      getSecretaryProfile: () =>
        ({
          name: 'Linxi',
          config: { agentType: 'antigravity', modelId: 'gemini-neon', serviceTier: 'default', reasoningEffort: 'medium' }
        }) as ReturnType<SecretaryDeps['getSecretaryProfile']>,
      onEvent: () => undefined,
      saveSecretaryProfile: () => assert.fail('unexpected profile save'),
      hire: async () => assert.fail('unexpected hire'),
      delegate: async () => assert.fail('unexpected delegate'),
      runFastUtilityTurn: async (input) => {
        prompts.push(JSON.parse(input.prompt) as Record<string, unknown>)
        return {
          ok: true,
          text: '收到。',
          agentType: 'antigravity',
          modelId: 'gemini-neon',
          reasoningEffort: 'medium',
          latencyMs: 1
        }
      }
    })
    t.after(() => service.dispose())

    const { threadId } = await service.openThread({ title: '溢出保护测试' })
    await service.sendMessage({ threadId, text: '让小栀尾号看下 ZuluTarget 的进展' })
    await service.waitIdle()

    const sit = prompts[0]!.situation as {
      employees: Array<{ botId: string }>
      projects: Array<{ id: string }>
    }
    assert.ok(Buffer.byteLength(JSON.stringify(sit), 'utf8') <= 6000)
    // Overflow must have dropped some entries, yet preserved the queryHint-matched tail entries!
    assert.ok(sit.employees.length < roster.length)
    assert.ok(sit.projects.length < projects.length)
    assert.equal(sit.employees.some((e) => e.botId === 'bot-60'), true)
    assert.equal(sit.projects.some((p) => p.id === 'proj-40'), true)
    // Surviving entries must stay in deterministic botId / id order.
    const empIds = sit.employees.map((e) => e.botId)
    assert.deepEqual(empIds, [...empIds].sort((a, b) => a.localeCompare(b)))
    const projIds = sit.projects.map((p) => p.id)
    assert.deepEqual(projIds, [...projIds].sort((a, b) => a.localeCompare(b)))
  })

  it('Gap-5: keeps office_set_room stably registered across empty and populated room lists', async (t: TestContext) => {
    const threads = new Map<string, SecretaryThread>()
    const seenToolSignatures: string[] = []
    let activeRooms: Array<{ id: string; kind: 'boss_office'; status: 'active'; name: string; lighting: number; curtains: 'open' }> = []
    let emptyRoomErr: string | null = null

    const service = new SecretaryService({
      spaceKey: 'personal',
      zh: () => true,
      autoTitleEnabled: () => false,
      threadStore: {
        listSecretaryThreads: async () => structuredClone([...threads.values()]),
        readSecretaryThread: async (id) => structuredClone(threads.get(id) ?? null),
        writeSecretaryThread: async (thread) => {
          threads.set(thread.id, structuredClone(thread))
        }
      },
      getTasks: () => [],
      getQueue: () => [],
      listProjects: () => [],
      listRoster: () => [],
      listRooms: () => activeRooms,
      setRoom: async () => undefined,
      getCapacity: () => ({ jobs: { used: 0, max: 4 }, workers: { used: 0, max: 4 } }),
      getSecretaryProfile: () =>
        ({
          name: 'Linxi',
          config: { agentType: 'codex', modelId: 'gpt-5.4', serviceTier: 'default', reasoningEffort: 'medium' }
        }) as ReturnType<SecretaryDeps['getSecretaryProfile']>,
      onEvent: () => undefined,
      saveSecretaryProfile: () => assert.fail('unexpected profile save'),
      hire: async () => assert.fail('unexpected hire'),
      delegate: async () => assert.fail('unexpected delegate'),
      runFastUtilityTurn: async (input) => {
        const tools = input.review?.tools ?? []
        seenToolSignatures.push(JSON.stringify(tools))
        if (activeRooms.length === 0) {
          try {
            await callOfficeTool(tools, 'office_set_room', { roomId: 'room-1', lighting: 0.5 })
          } catch (err) {
            emptyRoomErr = err instanceof Error ? err.message : String(err)
          }
        }
        return {
          ok: true,
          text: '好的。',
          agentType: 'codex',
          modelId: 'gpt-5.4',
          reasoningEffort: 'medium',
          latencyMs: 1,
          office: {
            agentType: 'codex',
            modelId: 'gpt-5.4',
            threadAccountId: 'acct-1',
            externalThreadId: 'ext-sec-rooms'
          }
        }
      }
    })
    t.after(() => service.dispose())

    const { threadId } = await service.openThread({ title: '房间工具稳定性' })
    await service.sendMessage({ threadId, text: '第一轮无房间' })
    await service.waitIdle()
    assert.match(emptyRoomErr ?? '', /No active rooms/i)

    activeRooms = [{ id: 'room-1', kind: 'boss_office', status: 'active', name: '办公室', lighting: 0.8, curtains: 'open' }]
    await service.sendMessage({ threadId, text: '第二轮有房间' })
    await service.waitIdle()

    assert.equal(seenToolSignatures.length, 2)
    assert.equal(seenToolSignatures[0], seenToolSignatures[1])
  })
})

describe('Adapter review fixes (H10, H11, M8, M10, M11, Gap-2, Gap-4)', () => {
  it('H10: enforces DEFAULT_MAX_IN_MEMORY_RUNTIMES = 24 hard cap on both ACP and Codex adapters', async () => {
    const defaultAcp = new AcpAgentAdapter()
    const defaultCodex = new CodexAppServerAdapter()
    assert.equal((defaultAcp as unknown as { maxInMemoryRuntimes: number }).maxInMemoryRuntimes, 24)
    assert.equal((defaultCodex as unknown as { maxInMemoryRuntimes: number }).maxInMemoryRuntimes, 24)

    for (const adapter of [
      new AcpAgentAdapter(undefined, undefined, undefined, { maxRuntimes: 2, maxInMemoryRuntimes: 2 }),
      new CodexAppServerAdapter(undefined, undefined, undefined, { maxRuntimes: 2, maxInMemoryRuntimes: 2 })
    ]) {
      const closed: string[] = []
      const runtimes = (adapter as unknown as { runtimes: Map<string, Record<string, unknown>> }).runtimes
      ;(adapter as unknown as { closeSession: (id: string) => Promise<void> }).closeSession = async (id: string) => {
        closed.push(id)
        runtimes.delete(id)
      }
      const mkRt = (sessionId: string, lastUsedAt: number, inMemoryThread: boolean, active = false) => ({
        sessionId,
        inMemoryThread,
        initializing: false,
        activeTurn: active ? {} : null,
        pendingApprovals: new Map(),
        pendingQuestions: new Map(),
        subagents: new Map(),
        subagentThreads: new Map(),
        lastUsedAt,
        client: { isAlive: true }
      })
      runtimes.set('mem-1', mkRt('mem-1', 100, true))
      runtimes.set('mem-2', mkRt('mem-2', 200, true))
      runtimes.set('ord-1', mkRt('ord-1', 50, false))

      // Incoming in-memory thread evicts oldest idle in-memory thread (mem-1) and leaves ordinary runtime untouched.
      await (adapter as unknown as { evictOverflowIdleRuntimes: (id: string, inMem?: boolean) => Promise<void> })
        .evictOverflowIdleRuntimes('mem-3', true)
      assert.deepEqual(closed, ['mem-1'])
      assert.equal(runtimes.has('mem-2'), true)
      assert.equal(runtimes.has('ord-1'), true)
    }
  })

  it('M8 & M11: ACP server-initiated mode updates invalidate appliedPermissionMode, and employeeLocalOnly skipModel preserves thought_level', async () => {
    const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'claude' })
    const rpcs: Array<{ method: string; params: Record<string, unknown> }> = []
    const rt: Record<string, unknown> = {
      sessionId: 'sess-m8',
      employeeLocalOnly: true,
      acpSessionId: 'acp-m8-1',
      cwd: process.cwd(),
      permissionMode: 'plan',
      appliedPermissionMode: null as string | null,
      appliedModeId: null as string | null,
      appliedModelId: null as string | null,
      appliedModelKey: null as string | null,
      appliedEffort: null as string | null,
      envFingerprint: 'fp',
      suppressUpdates: false,
      abandonedForkIds: new Set<string>(),
      subagents: new Map(),
      subagentAliases: new Map(),
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      activeTurn: null,
      options: {
        modes: { currentModeId: 'default', availableModes: [{ id: 'default' }, { id: 'plan' }] },
        models: {
          currentModelId: 'claude-sonnet',
          availableModels: [{ modelId: 'claude-sonnet', name: 'Claude Sonnet' }]
        },
        configOptions: [
          {
            id: 'thought_level',
            category: 'thought_level',
            currentValue: 'high',
            options: [
              { value: 'low', name: 'Low' },
              { value: 'high', name: 'High' }
            ]
          }
        ]
      },
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          rpcs.push({ method, params })
          if (method === 'session/set_config_option') {
            const opts = (rt.options as { configOptions: Array<{ id: string; currentValue: string }> }).configOptions
            for (const opt of opts) {
              if (opt.id === params.configId) opt.currentValue = String(params.value)
            }
            return { configOptions: opts }
          }
          return {}
        }
      }
    }

    const sync = (
      adapter as unknown as {
        syncAcpModeAndModel: (
          r: unknown,
          mode: AgentSendTurnParams['permissionMode'],
          modelId: string | null,
          effort: AgentSendTurnParams['reasoningEffort']
        ) => Promise<void>
      }
    ).syncAcpModeAndModel.bind(adapter)
    const handleNotif = (
      adapter as unknown as { handleNotification: (r: unknown, notif: { method: string; params: unknown }) => void }
    ).handleNotification.bind(adapter)

    // Initial sync with null effort sets plan mode and default effort ('low').
    await sync(rt, 'plan', 'claude-sonnet', null)
    assert.equal(rt.appliedModeId, 'plan')
    assert.equal(rt.appliedPermissionMode, 'plan')

    // Simulate external thought_level value ('high') already active; switching permissionMode only
    // with modelAlreadyApplied=true MUST pass skipModel:true and NOT reset thought_level!
    ;((rt.options as { configOptions: Array<{ currentValue: string }> }).configOptions[0]!).currentValue = 'high'
    rpcs.length = 0
    await sync(rt, 'ask', 'claude-sonnet', null)
    assert.deepEqual(
      rpcs.map((r) => [r.method, r.params.modeId]),
      [['session/set_mode', 'default']]
    )
    assert.equal(((rt.options as { configOptions: Array<{ currentValue: string }> }).configOptions[0]!).currentValue, 'high')

    // M8: Server-initiated current_mode_update shifts mode to 'plan' -> invalidates appliedPermissionMode.
    handleNotif(rt, {
      method: 'session/update',
      params: { sessionId: 'acp-m8-1', update: { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } }
    })
    assert.equal(rt.appliedModeId, 'plan')
    assert.equal(rt.appliedPermissionMode, null)

    // Next sync requesting 'ask' MUST re-apply mode back to 'default'!
    rpcs.length = 0
    await sync(rt, 'ask', 'claude-sonnet', null)
    assert.equal(rpcs.some((r) => r.method === 'session/set_mode' && r.params.modeId === 'default'), true)

    // M8: config_option_update changing mode also invalidates appliedPermissionMode.
    const cfgRt = {
      ...rt,
      appliedModeId: 'plan',
      appliedPermissionMode: 'plan',
      options: {
        configOptions: [
          { id: 'mode', category: 'mode', currentValue: 'plan', options: [{ value: 'plan', name: 'Plan' }, { value: 'default', name: 'Default' }] }
        ]
      }
    }
    handleNotif(cfgRt, {
      method: 'session/update',
      params: {
        sessionId: 'acp-m8-1',
        update: {
          sessionUpdate: 'config_option_update',
          configOptions: [
            { id: 'mode', category: 'mode', currentValue: 'default', options: [{ value: 'plan', name: 'Plan' }, { value: 'default', name: 'Default' }] }
          ]
        }
      }
    })
    assert.equal(cfgRt.appliedModeId, 'default')
    assert.equal(cfgRt.appliedPermissionMode, null)
  })

  it('H11 & Gap-2 (ACP): tracks compaction on turn_completed, avoids OpenAI-style double-count, includes cacheWriteTokens, resolves default modelId, and accumulates cumulative metrics', async () => {
    // 1. OpenAI-style ACP backend (cursor): inputTokens already includes cachedReadTokens -> DO NOT double-count!
    const cursorAdapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'cursor' })
    const cursorEvents: AgentStreamEvent[] = []
    const reportedUsage: Array<{ modelId: string | null; total: number | null }> = []
    ;(cursorAdapter as unknown as { cachedCatalog: unknown }).cachedCatalog = {
      agentType: 'cursor',
      defaultModelId: 'gpt-5-cursor',
      fetchedAt: AT,
      models: [{ id: 'gpt-5-cursor', displayName: 'GPT-5', efforts: [], contextWindow: 100_000 }]
    }
    let cursorTurnNum = 0
    const cursorRt = {
      sessionId: 'sess-cursor',
      employeeLocalOnly: false,
      acpSessionId: 'acp-cursor-1',
      cwd: process.cwd(),
      permissionMode: 'ask',
      appliedPermissionMode: 'ask',
      appliedModeId: 'agent',
      appliedModelId: null as string | null,
      appliedModelKey: null as string | null,
      appliedEffort: null as string | null,
      suppressUpdates: false,
      abandonedForkIds: new Set<string>(),
      options: { modes: { currentModeId: 'agent', availableModes: [{ id: 'agent' }] } },
      availableCommands: [],
      subagents: new Map(),
      subagentAliases: new Map(),
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      activeTurn: null as unknown,
      lastUsedAt: 0,
      lastTurnCompletedAt: 0,
      client: {
        isAlive: true,
        request: async (method: string) => {
          if (method === 'session/prompt') {
            cursorTurnNum += 1
            if (cursorTurnNum === 2) {
              // Emit ACP compaction event during Turn 2
              ;(cursorAdapter as unknown as { handleNotification: (r: unknown, n: unknown) => void }).handleNotification(cursorRt, {
                method: 'session/update',
                params: { sessionId: 'acp-cursor-1', update: { sessionUpdate: 'context_compaction' } }
              })
            }
            return {
              stopReason: 'end_turn',
              usage: { inputTokens: 10_000, cachedReadTokens: 8_000, outputTokens: 500 }
            }
          }
          return {}
        }
      }
    }
    const promptCursor = (
      cursorAdapter as unknown as {
        promptSession: (r: unknown, p: AgentSendTurnParams, id: string, fresh: boolean) => Promise<void>
      }
    ).promptSession.bind(cursorAdapter)

    const runCursorTurn = (id: string) =>
      promptCursor(
        cursorRt,
        baseTurnParams({
          sessionId: 'sess-cursor',
          messageId: id,
          modelId: null,
          onUsage: (_kind, modelId, usage) => reportedUsage.push({ modelId, total: usage?.totalTokens ?? null }),
          callbacks: { onEvent: (e) => cursorEvents.push(e), onExternalThreadId: () => undefined }
        }),
        'acp-cursor-1',
        false
      )

    await runCursorTurn('m1')
    await runCursorTurn('m2')

    const usageEvents = cursorEvents.filter((e): e is Extract<AgentStreamEvent, { type: 'usage_updated' }> => e.type === 'usage_updated')
    assert.equal(usageEvents.length, 2)
    // Turn 1: usedTokens MUST be 10_000 (NOT 18_000 double-counted!)
    assert.equal(usageEvents[0]!.usage.usedTokens, 10_000)
    assert.equal(usageEvents[0]!.usage.inputIncludesCached, true)
    assert.equal(usageEvents[0]!.usage.cumulativeInputTokens, 10_000)
    assert.equal(usageEvents[0]!.usage.cumulativeCachedTokens, 8_000)
    assert.equal(usageEvents[0]!.usage.cumulativeOutputTokens, 500)
    assert.equal(usageEvents[0]!.usage.cacheHitRate, 80)
    // Turn 2: cumulative totals accumulate across turns
    assert.equal(usageEvents[1]!.usage.cumulativeInputTokens, 20_000)
    assert.equal(usageEvents[1]!.usage.cumulativeCachedTokens, 16_000)
    assert.equal(usageEvents[1]!.usage.cumulativeOutputTokens, 1_000)
    assert.equal(usageEvents[1]!.usage.cacheHitRate, 80)
    // Default modelId fallback is preserved on onUsage (not dropped to null!)
    assert.equal(reportedUsage[0]!.modelId, 'gpt-5-cursor')
    // Turn 2 turn_completed carries compacted: true
    const completions = cursorEvents.filter((e): e is Extract<AgentStreamEvent, { type: 'turn_completed' }> => e.type === 'turn_completed')
    assert.equal(completions[0]!.compacted, undefined)
    assert.equal(completions[1]!.compacted, true)

    // 2. Claude ACP backend: uncached inputTokens + cache_read_input_tokens + cache_creation_input_tokens
    const claudeAdapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'claude' })
    const claudeEvents: AgentStreamEvent[] = []
    const claudeRt = {
      ...cursorRt,
      sessionId: 'sess-claude-usage',
      acpSessionId: 'acp-claude-u1',
      appliedModelId: 'claude-sonnet-4',
      cumulativeUsage: undefined,
      activeTurn: null as unknown,
      client: {
        isAlive: true,
        request: async (method: string) =>
          method === 'session/prompt'
            ? {
                stopReason: 'end_turn',
                usage: {
                  inputTokens: 1_000,
                  cache_read_input_tokens: 8_000,
                  cache_creation_input_tokens: 1_000,
                  outputTokens: 400,
                  contextWindow: 200_000
                }
              }
            : {}
      }
    }
    await (
      claudeAdapter as unknown as {
        promptSession: (r: unknown, p: AgentSendTurnParams, id: string, fresh: boolean) => Promise<void>
      }
    ).promptSession(
      claudeRt,
      baseTurnParams({
        sessionId: 'sess-claude-usage',
        messageId: 'cm1',
        modelId: null,
        callbacks: { onEvent: (e) => claudeEvents.push(e), onExternalThreadId: () => undefined }
      }),
      'acp-claude-u1',
      false
    )
    const claudeUsage = claudeEvents.find(
      (e): e is Extract<AgentStreamEvent, { type: 'usage_updated' }> => e.type === 'usage_updated'
    )?.usage
    assert.ok(claudeUsage)
    assert.equal(claudeUsage.inputIncludesCached, false)
    assert.equal(claudeUsage.usedTokens, 10_000) // 1000 uncached + 8000 read + 1000 write
    assert.equal(claudeUsage.cacheWriteTokens, 1_000)
    assert.equal(claudeUsage.cumulativeCacheWriteTokens, 1_000)
    assert.equal(claudeUsage.cacheHitRate, 80)
  })

  it('H11, M10, M11, Gap-2 (Codex): cumulative SessionUsage + pre-turnId race + preserve usageTotal + compaction + model A->B->null + rollout effort preservation + screenshot mimeType', async (t: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'codex-fixes-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const env = cliAccountEnv('codex', join(root, 'acct'))
    mkdirSync(env.CODEX_HOME, { recursive: true })
    const adapter = new CodexAppServerAdapter(
      () => ({ agentExtraEnv: env }) as unknown as AppSettings,
      undefined,
      () => ({ codexHomeDir: env.CODEX_HOME, agyGeminiDir: join(root, 'agy'), agyAppDataDirName: 'agy' }),
      { resolveCodexAccountKey: () => 'acct-codex' }
    )

    const turnStarts: Array<Record<string, unknown>> = []
    const events: AgentStreamEvent[] = []
    const reportedDeltas: Array<{ modelId: string | null; input: number | null; cached: number | null }> = []
    let turnMode: 'race-and-compact' | 'silent-usage' | 'plain' = 'race-and-compact'
    const rt: Record<string, unknown> = {
      sessionId: 'codex-fixes-1',
      inMemoryThread: false,
      accountKey: 'acct-codex',
      codexHomeDir: env.CODEX_HOME,
      threadId: null,
      threadModel: null,
      appliedEffort: undefined,
      appliedEffortModel: undefined,
      usageTotal: null,
      cwd: root,
      permissionMode: 'ask',
      modelId: null,
      reasoningEffort: null,
      serviceTier: 'default',
      runtimeFingerprint: 'fp',
      grantFingerprint: 'gfp',
      employeeLocalOnly: false,
      allowNativeMemories: false,
      hasKnowledgeMcp: false,
      hasIIParkMcp: false,
      hasBrowserMcp: false,
      hasComputerMcp: false,
      hasWorkbenchMcp: false,
      hasSubagentMcp: false,
      officeChat: false,
      envFingerprint: 'efp',
      lastUsedAt: Date.now(),
      initializing: false,
      activeTurn: null,
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      deniedForkThreadIds: new Set(),
      subagentThreads: new Map(),
      client: {
        isAlive: true,
        request: async (method: string, params: Record<string, unknown>) => {
          if (method === 'model/list') {
            return {
              data: [
                {
                  id: 'gpt-5.4',
                  displayName: 'GPT-5.4',
                  isDefault: true,
                  defaultReasoningEffort: 'medium',
                  supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }]
                },
                {
                  id: 'model-A',
                  displayName: 'Model A',
                  isDefault: false,
                  defaultReasoningEffort: 'high',
                  supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }]
                },
                {
                  id: 'model-B',
                  displayName: 'Model B',
                  isDefault: false,
                  defaultReasoningEffort: 'low',
                  supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }]
                }
              ],
              nextCursor: null
            }
          }
          if (method === 'thread/resume') {
            // Persisted rollout has 'high' even though catalog default for gpt-5.4 is 'medium'!
            assert.equal((params.config as Record<string, unknown> | undefined)?.model_reasoning_effort, undefined)
            return { thread: { id: String(params.threadId) }, model: 'gpt-5.4', reasoningEffort: 'high' }
          }
          if (method === 'turn/start') {
            turnStarts.push(params)
            const id = `turn-${turnStarts.length}`
            const handleNotif = (
              adapter as unknown as { handleNotification: (r: unknown, n: { method: string; params: unknown }) => void }
            ).handleNotification.bind(adapter)
            if (turnMode === 'race-and-compact') {
              // Emit thread/tokenUsage/updated BEFORE turn/start resolves (turn.turnId is still null!).
              handleNotif(rt, {
                method: 'thread/tokenUsage/updated',
                params: {
                  threadId: 'thr-resumed',
                  turnId: id,
                  tokenUsage: {
                    modelContextWindow: 200_000,
                    last: { inputTokens: 12_000, cachedInputTokens: 10_000, outputTokens: 500, totalTokens: 12_500 },
                    total: { inputTokens: 100_000, cachedInputTokens: 94_000, outputTokens: 5_000, totalTokens: 105_000 }
                  }
                }
              })
              queueMicrotask(() => {
                // H11: Provider auto-compaction item during a normal turn
                handleNotif(rt, {
                  method: 'item/completed',
                  params: { threadId: 'thr-resumed', turnId: id, item: { id: 'cmp-1', type: 'contextCompaction' } }
                })
                handleNotif(rt, {
                  method: 'turn/completed',
                  params: { threadId: 'thr-resumed', turn: { id, status: 'completed' } }
                })
              })
            } else {
              queueMicrotask(() => {
                handleNotif(rt, {
                  method: 'turn/completed',
                  params: { threadId: 'thr-resumed', turn: { id, status: 'completed' } }
                })
              })
            }
            return { turn: { id } }
          }
          return {}
        }
      }
    }
    ;(adapter as unknown as { ensureRuntime: () => Promise<unknown> }).ensureRuntime = async () => rt
    ;(adapter as unknown as { runtimes: Map<string, unknown> }).runtimes.set('codex-fixes-1', rt)

    // Turn 1: Cold resume with unpinned effort -> preserves persisted 'high' (M10),
    // captures pre-turnId usageBaseline (Gap-2), emits cumulative SessionUsage (Gap-2), and flags compacted (H11).
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-fixes-1',
        cwd: root,
        externalThreadId: 'thr-resumed',
        modelId: null,
        reasoningEffort: null,
        onUsage: (_kind, modelId, u) =>
          reportedDeltas.push({ modelId, input: u?.inputTokens ?? null, cached: u?.cachedTokens ?? null }),
        callbacks: { onEvent: (e) => events.push(e), onExternalThreadId: () => undefined }
      })
    )
    assert.equal(turnStarts[0]!.effort, 'high')
    assert.deepEqual(reportedDeltas[0], { modelId: 'gpt-5.4', input: 12_000, cached: 10_000 })
    const usageEv = events.find((e): e is Extract<AgentStreamEvent, { type: 'usage_updated' }> => e.type === 'usage_updated')?.usage as SessionUsage
    assert.equal(usageEv.usedTokens, 12_000)
    assert.equal(usageEv.inputIncludesCached, true)
    assert.equal(usageEv.cumulativeInputTokens, 100_000)
    assert.equal(usageEv.cumulativeCachedTokens, 94_000)
    assert.equal(usageEv.cumulativeOutputTokens, 5_000)
    assert.equal(usageEv.cacheHitRate, 94)
    const completedEv = events.find((e): e is Extract<AgentStreamEvent, { type: 'turn_completed' }> => e.type === 'turn_completed')
    assert.equal(completedEv?.compacted, true)

    // Turn 2: Turn ends WITHOUT tokenUsage notification -> rt.usageTotal MUST NOT be wiped to null!
    // Also uses preserveWarmSessionMode: true with explicit 'low' -> MUST NOT overwrite rt.appliedEffort ('high')!
    turnMode = 'silent-usage'
    await adapter.sendTurn(
      baseTurnParams({
        sessionId: 'codex-fixes-1',
        cwd: root,
        externalThreadId: 'thr-resumed',
        modelId: null,
        reasoningEffort: 'low',
        preserveWarmSessionMode: true,
        callbacks: { onEvent: () => undefined, onExternalThreadId: () => undefined }
      })
    )
    assert.notEqual(rt.usageTotal, null)
    assert.equal(rt.appliedEffort, 'high')
    assert.equal(rt.appliedEffortModel, 'gpt-5.4')

    // Turn 3 -> 4 -> 5 (M10 model A -> B -> null): rt.threadModel updates on turn/start and resolves catalog default on null!
    turnMode = 'plain'
    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-fixes-1', cwd: root, modelId: 'model-A', reasoningEffort: null }))
    assert.equal(turnStarts[2]!.model, 'model-A')
    assert.equal(rt.threadModel, 'model-A')

    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-fixes-1', cwd: root, modelId: 'model-B', reasoningEffort: null }))
    assert.equal(turnStarts[3]!.model, 'model-B')
    assert.equal(rt.threadModel, 'model-B')

    await adapter.sendTurn(baseTurnParams({ sessionId: 'codex-fixes-1', cwd: root, modelId: null, reasoningEffort: null }))
    assert.equal(turnStarts[4]!.model, 'gpt-5.4')
    assert.equal(rt.threadModel, 'gpt-5.4')

    // M11: browser screenshot string fallback respects mimeType and defaults to image/jpeg (never hardcoded PNG)
    rt.activeTurn = {
      threadId: 'thr-resumed',
      turnId: 'turn-img',
      declineAllApprovals: false,
      officeTurnTools: [
        {
          name: browserToolName,
          description: 'browser',
          inputSchema: {},
          run: () => JSON.stringify({ image: 'AAAA', mimeType: 'image/webp' })
        }
      ]
    }
    const handleReq = (
      adapter as unknown as {
        handleServerRequest: (r: unknown, req: { id: number; method: string; params: Record<string, unknown> }) => Promise<unknown>
      }
    ).handleServerRequest.bind(adapter)
    const webpRes = (await handleReq(rt, {
      id: 1,
      method: 'item/tool/call',
      params: { threadId: 'thr-resumed', turnId: 'turn-img', tool: browserToolName, arguments: { action: 'screenshot' } }
    })) as { success: boolean; contentItems: Array<{ imageUrl?: string }> }
    assert.equal(webpRes.success, true)
    assert.equal(webpRes.contentItems[0]?.imageUrl, 'data:image/webp;base64,AAAA')

    ;(rt.activeTurn as { officeTurnTools: OfficeTurnTool[] }).officeTurnTools[0]!.run = () => JSON.stringify({ image: 'BBBB' })
    const jpegRes = (await handleReq(rt, {
      id: 2,
      method: 'item/tool/call',
      params: { threadId: 'thr-resumed', turnId: 'turn-img', tool: browserToolName, arguments: { action: 'screenshot' } }
    })) as { success: boolean; contentItems: Array<{ imageUrl?: string }> }
    assert.equal(jpegRes.success, true)
    assert.equal(jpegRes.contentItems[0]?.imageUrl, 'data:image/jpeg;base64,BBBB')
  })

  it('Gap-4: multiplexes identical Codex sessions onto one shared app-server lease while isolating distinct grants', {
    skip: process.platform === 'win32',
    timeout: 15000
  }, async (t: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'codex-lease-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    mkdirSync(workspace, { recursive: true })
    const script = join(root, 'fake-codex.cjs')
    writeFileSync(
      script,
      `#!${process.execPath}
const readline = require('node:readline')
let n = 0
readline.createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line)
  if (msg.id === undefined) return
  if (msg.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'fake-codex' } }))
    return
  }
  if (msg.method === 'config/read') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { config: { mcp_servers: {} } } }))
    return
  }
  if (msg.method === 'thread/start') {
    n += 1
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thr-' + process.pid + '-' + n }, model: 'gpt-5.4' } }))
    return
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { pid: process.pid } }))
})
`,
      { mode: 0o700 }
    )
    const env = cliAccountEnv('codex', join(root, 'acct'))
    mkdirSync(env.CODEX_HOME, { recursive: true })
    const adapter = new CodexAppServerAdapter(
      () => ({ agentBinaryOverrides: { codex: script }, agentExtraEnv: env }) as unknown as AppSettings,
      undefined,
      () => ({ codexHomeDir: env.CODEX_HOME, agyGeminiDir: join(root, 'agy'), agyAppDataDirName: 'agy' }),
      { resolveCodexAccountKey: () => 'acct-shared' }
    )
    t.after(() => adapter.disposeAll())

    const ensureRuntime = (p: AgentSendTurnParams) =>
      (adapter as unknown as { ensureRuntime: (p: AgentSendTurnParams) => Promise<{ client: { isAlive: boolean; request: (m: string, p: unknown) => Promise<{ pid: number }> } }> })
        .ensureRuntime(p)

    const [rtA, rtB] = await Promise.all([
      ensureRuntime(baseTurnParams({ sessionId: 'venue-seat-1', cwd: workspace, employeeLocalOnly: true, permissionMode: 'plan', sandboxOverride: 'read-only' })),
      ensureRuntime(baseTurnParams({ sessionId: 'venue-seat-2', cwd: workspace, employeeLocalOnly: true, permissionMode: 'plan', sandboxOverride: 'read-only' }))
    ])
    // Concurrent identical sessions share a single codex app-server client/process!
    assert.equal(rtA.client, rtB.client)
    const pidA = (await rtA.client.request('ping', {})).pid
    const pidB = (await rtB.client.request('ping', {})).pid
    assert.equal(pidA, pidB)

    // Session with a distinct grant (browserMcp) MUST get its own isolated process.
    const rtOther = await ensureRuntime(
      baseTurnParams({
        sessionId: 'boss-chat',
        cwd: workspace,
        browserMcp: { baseUrl: 'http://127.0.0.1:9', mcpUrl: 'http://127.0.0.1:9/mcp', token: 'secret-tok' }
      })
    )
    assert.notEqual(rtOther.client, rtA.client)
    const pidOther = (await rtOther.client.request('ping', {})).pid
    assert.notEqual(pidOther, pidA)

    // Closing seat-1 keeps seat-2's shared client alive; closing seat-2 disposes it.
    await adapter.closeSession('venue-seat-1')
    assert.equal(rtB.client.isAlive, true)
    await adapter.closeSession('venue-seat-2')
    assert.equal(rtB.client.isAlive, false)
  })

  it('Gap-4 regressions: settles activeTurn when closing last lease session, prevents skill-root TOCTOU, and enforces everMultiplexed routing', {
    skip: process.platform === 'win32',
    timeout: 15000
  }, async (t: TestContext) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'codex-lease-reg-')))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    mkdirSync(workspace, { recursive: true })
    const skillA = makeSkill(root, 'skill-alpha')
    const script = join(root, 'fake-codex-hang.cjs')
    writeFileSync(
      script,
      `#!${process.execPath}
const readline = require('node:readline')
let n = 0
readline.createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line)
  if (msg.id === undefined) return
  if (msg.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'fake-codex' } }))
    return
  }
  if (msg.method === 'config/read') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { config: { mcp_servers: {} } } }))
    return
  }
  if (msg.method === 'mcpServerStatus/list') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { data: [], nextCursor: null } }))
    return
  }
  if (msg.method === 'model/list') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { data: [{ id: 'gpt-5.4', displayName: 'GPT-5.4', isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }], nextCursor: null } }))
    return
  }
  if (msg.method === 'thread/start') {
    n += 1
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thr-' + process.pid + '-' + n }, model: 'gpt-5.4' } }))
    return
  }
  if (msg.method === 'turn/start') {
    // Deliberately never send turn/completed so closeSession must settle the active turn without hanging!
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-live-' + n } } }))
    return
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { pid: process.pid } }))
})
`,
      { mode: 0o700 }
    )
    const env = cliAccountEnv('codex', join(root, 'acct'))
    mkdirSync(env.CODEX_HOME, { recursive: true })
    const adapter = new CodexAppServerAdapter(
      () => ({ agentBinaryOverrides: { codex: script }, agentExtraEnv: env }) as unknown as AppSettings,
      undefined,
      () => ({ codexHomeDir: env.CODEX_HOME, agyGeminiDir: join(root, 'agy'), agyAppDataDirName: 'agy' }),
      { resolveCodexAccountKey: () => 'acct-reg' }
    )
    t.after(() => adapter.disposeAll())

    // 1. Closing the LAST session on a lease while an active turn is running MUST settle turnDone & emit stopped:true.
    const events: AgentStreamEvent[] = []
    let turnStartedResolve!: () => void
    const turnStartedP = new Promise<void>((r) => { turnStartedResolve = r })
    const sendPromise = adapter.sendTurn(
      baseTurnParams({
        sessionId: 'solo-active',
        cwd: workspace,
        employeeLocalOnly: true,
        permissionMode: 'plan',
        sandboxOverride: 'read-only',
        declineAllApprovals: true,
        callbacks: {
          onEvent: (ev) => {
            events.push(ev)
            if (ev.type === 'turn_started') turnStartedResolve()
          },
          onExternalThreadId: () => undefined
        }
      })
    )
    await turnStartedP
    await adapter.closeSession('solo-active')
    await sendPromise
    const completed = events.find((e): e is Extract<AgentStreamEvent, { type: 'turn_completed' }> => e.type === 'turn_completed')
    assert.ok(completed)
    assert.equal(completed.stopped, true)

    // 2. Skill-root TOCTOU: reusing a 1-session lease with a new librarySkills immediately delists the old lease key
    //    so an incoming session with the old rootsKey cannot join it.
    const ensureRuntime = (p: AgentSendTurnParams) =>
      (adapter as unknown as { ensureRuntime: (p: AgentSendTurnParams) => Promise<{ client: unknown; processLease?: { everMultiplexed: boolean } }> }).ensureRuntime(p)
    const rtBase = await ensureRuntime(baseTurnParams({ sessionId: 'toctou-1', cwd: workspace, librarySkills: [] }))
    const rtMutated = await ensureRuntime(baseTurnParams({ sessionId: 'toctou-1', cwd: workspace, librarySkills: [skillA] }))
    assert.equal(rtMutated, rtBase)
    const rtOldRoots = await ensureRuntime(baseTurnParams({ sessionId: 'toctou-2', cwd: workspace, librarySkills: [] }))
    assert.notEqual(rtOldRoots.client, rtBase.client)
    await adapter.closeSession('toctou-1')
    await adapter.closeSession('toctou-2')

    // 3. Post-close everMultiplexed routing: once a lease was shared by >=2 sessions and drops back to 1,
    //    a threadless server request or late request for the closed sibling's threadId MUST be declined (never routed to survivor!).
    const [rtSurv, rtClose] = await Promise.all([
      ensureRuntime(baseTurnParams({ sessionId: 'mux-surv', cwd: workspace, employeeLocalOnly: true, permissionMode: 'plan', sandboxOverride: 'read-only' })),
      ensureRuntime(baseTurnParams({ sessionId: 'mux-close', cwd: workspace, employeeLocalOnly: true, permissionMode: 'plan', sandboxOverride: 'read-only' }))
    ])
    assert.equal(rtSurv.client, rtClose.client)
    assert.equal(rtSurv.processLease?.everMultiplexed, true)
    ;(rtSurv as unknown as { threadId: string }).threadId = 'thr-survivor'
    await adapter.closeSession('mux-close')
    let survivorSawReq = false
    const origHandleReq = (adapter as unknown as { handleServerRequest: (rt: unknown, req: unknown) => Promise<unknown> }).handleServerRequest
    ;(adapter as unknown as { handleServerRequest: (rt: unknown, req: unknown) => Promise<unknown> }).handleServerRequest = async (rt, req) => {
      if (rt === rtSurv) survivorSawReq = true
      return origHandleReq.call(adapter, rt, req)
    }
    const routeReq = (adapter as unknown as { routeLeaseServerRequest: (l: unknown, req: unknown) => Promise<unknown> }).routeLeaseServerRequest.bind(adapter)
    const threadlessRes = await routeReq(rtSurv.processLease, { id: 1, method: 'item/commandExecution/requestApproval', params: {} })
    assert.deepEqual(threadlessRes, { decision: 'decline' })
    const closedSiblingRes = await routeReq(rtSurv.processLease, { id: 2, method: 'item/tool/call', params: { threadId: 'thr-closed-sibling', turnId: 't1', tool: 'x' } })
    assert.deepEqual(closedSiblingRes, { success: false, errorMessage: 'Tool execution is disabled' })
    assert.equal(survivorSawReq, false)
  })
})

describe('MeetingService M9 persona delta and Gap-5 conclude toolSignature stability', () => {
  it('delivers persona/language edits via resumePrompt and keeps host tool schema & lane identical between speak and conclude', async (t: TestContext) => {
    const meetings = new Map<string, Meeting>()
    let personaText = 'Be concise and analytical.'
    let zh = true
    const calls: Array<{
      mode: string
      lane?: string
      toolsJson: string
      resumePrompt: string
      prompt: string
      phaseErrors: string[]
    }> = []

    const makeService = () =>
      new MeetingService({
        spaceKey: 'personal',
        zh: () => zh,
        store: {
          readMeeting: async (id) => structuredClone(meetings.get(id) ?? null),
          listMeetings: async () => structuredClone([...meetings.values()]),
          writeMeeting: async (m) => {
            meetings.set(m.id, structuredClone(m))
          }
        },
        listProjects: () => [],
        getBossName: () => 'Boss',
        onEvent: () => undefined,
        readPersona: () => personaText,
        getParticipantInfo: (id) =>
          id === SECRETARY_ID
            ? { id: SECRETARY_ID, role: 'secretary', name: 'Linxi', title: 'Host', retired: false }
            : id === 'emp-1'
              ? { id: 'emp-1', role: 'employee', name: 'Alex', title: 'Eng', retired: false }
              : null,
        delegate: async () => ({ taskIds: [] }),
        runFastUtilityTurn: async (input) => {
          const parsed = JSON.parse(input.prompt) as { mode: string }
          const tools = input.review?.tools ?? []
          const phaseErrors: string[] = []
          if (parsed.mode === 'speak') {
            try {
              await callOfficeTool(tools, 'meeting_decision', { decision: 'Should fail in speak' })
            } catch (err) {
              phaseErrors.push(err instanceof Error ? err.message : String(err))
            }
          } else if (parsed.mode === 'conclude') {
            try {
              await callOfficeTool(tools, 'meeting_invite', { participantIds: ['emp-1'] })
            } catch (err) {
              phaseErrors.push(err instanceof Error ? err.message : String(err))
            }
            try {
              await callOfficeTool(tools, 'meeting_gesture', { lookAt: 'board' })
            } catch (err) {
              phaseErrors.push(err instanceof Error ? err.message : String(err))
            }
            await callOfficeTool(tools, 'meeting_decision', { decision: 'Ship cache optimization' })
          }
          calls.push({
            mode: parsed.mode,
            lane: input.review?.lane,
            toolsJson: JSON.stringify(tools),
            resumePrompt: input.review?.office?.resumePrompt ?? '',
            prompt: input.prompt,
            phaseErrors
          })
          return {
            ok: true,
            text: parsed.mode === 'conclude' ? 'Summary complete.' : 'Host turn reply.',
            agentType: 'codex',
            modelId: 'gpt-5.4',
            reasoningEffort: 'medium',
            latencyMs: 1,
            office: {
              agentType: 'codex',
              modelId: 'gpt-5.4',
              threadAccountId: 'acct-1',
              externalThreadId: 'ext-host-1'
            }
          }
        }
      })

    const service = makeService()
    t.after(() => service.dispose())

    const meeting = await service.create({
      hostId: SECRETARY_ID,
      topic: 'Cache Architecture',
      participantIds: [SECRETARY_ID, 'emp-1'],
      openingPrompt: 'Start discussion',
      autoStart: true
    })
    await service.waitIdle()
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.mode, 'speak')
    assert.match(calls[0]!.phaseErrors[0] ?? '', /only available when concluding/i)

    // Turn 2 with UNCHANGED persona & language -> resumePrompt omits personaNotes & languageRule!
    await service.send({ meetingId: meeting.id, text: 'Any updates?', mentionIds: [SECRETARY_ID] })
    await service.waitIdle()
    assert.equal(calls.length, 2)
    const resume2 = JSON.parse(calls[1]!.resumePrompt) as Record<string, unknown>
    assert.equal('personaNotes' in resume2, false)
    assert.equal('languageRule' in resume2, false)

    // Edit persona + toggle language before conclude -> resumePrompt delivers personaNotes & languageRule delta!
    personaText = 'Adopt bullet-point executive summary style.'
    zh = false
    const concluded = await service.conclude(meeting.id)
    assert.equal(concluded.status, 'concluded')
    assert.deepEqual(concluded.conclusion?.decisions, ['Ship cache optimization'])
    assert.equal(calls.length, 3)
    const speakCall = calls[0]!
    const concludeCall = calls[2]!
    // Gap-5: host tool schema and lane are 100% identical between speak and conclude!
    assert.equal(concludeCall.toolsJson, speakCall.toolsJson)
    assert.equal(concludeCall.lane, speakCall.lane)
    assert.equal(concludeCall.lane, `meeting:${meeting.id}:${SECRETARY_ID}`)
    assert.equal(concludeCall.phaseErrors.length, 2)
    assert.match(concludeCall.phaseErrors[0]!, /only available during discussion/i)
    assert.match(concludeCall.phaseErrors[1]!, /only available during discussion/i)
    // M9: persona & language delta delivered in conclude resumePrompt!
    const resume3 = JSON.parse(concludeCall.resumePrompt) as Record<string, unknown>
    assert.equal(resume3.personaNotes, 'Adopt bullet-point executive summary style.')
    assert.match(String(resume3.languageRule ?? ''), /language of the discussion/i)

    // M9 cold restart: new MeetingService instance (empty in-memory baseline) with persisted speakerContexts
    // still delivers personaNotes in resumePrompt so Codex cold thread/resume picks up persona edits!
    const restarted = makeService()
    t.after(() => restarted.dispose())
    await restarted.send({ meetingId: meeting.id, text: 'One more question after restart', mentionIds: [SECRETARY_ID] })
    await restarted.waitIdle()
    const resumeAfterRestart = JSON.parse(calls[3]!.resumePrompt) as Record<string, unknown>
    assert.equal(resumeAfterRestart.personaNotes, 'Adopt bullet-point executive summary style.')
  })
})
