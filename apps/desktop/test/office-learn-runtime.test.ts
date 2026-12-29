import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { describe, it, type TestContext } from 'node:test'
import {
  AcpAgentAdapter,
  buildAgyEagerMcpMeta,
  extractAgyMcpToolIdentity,
  isOfficeTurnCall,
  prepareAgySessionOverlayDir,
  stripManagedAgyMcpConfig,
  syncAgyEagerMcpConfig
} from '../src/main/agents/agy-adapter.js'
import {
  EMPLOYEE_GUIDE_DIGEST,
  EMPLOYEE_WARM_GUIDE_REMINDER,
  LocalAgentEngine
} from '../src/main/agents/engine.js'
import {
  conversationGuide,
  officeLearnGuide,
  parseOrchestrationGuide
} from '../src/main/agents/orchestration.js'
import {
  hasValidOwnerQuote,
  ownerFeedbackTools,
  readOwnerFeedback
} from '../src/main/agents/owner-feedback.js'
import {
  SubagentMcpServer,
  type SubagentEngineBridge
} from '../src/main/agents/subagent-mcp-server.js'
import { officeToolTitleParts } from '../src/main/ui-error.js'
import type {
  AgentAdapter,
  AgentSendTurnParams,
  SubagentMcpConfig
} from '../src/main/agents/types.js'
import { CAMPUS_DIALOGUE_GUIDANCE } from '../src/main/company/soul.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import { SpaceManager } from '../src/main/spaces/manager.js'
import { OFFICE_TOOLS } from '../src/shared/employees.js'
import {
  extractTrustedAcpToolMeta,
  isSafeAutoApproveSubagentMcpToolCall
} from '../src/shared/knowledge-extraction.js'
import { hasValidOwnerQuote as sharedHasValidOwnerQuote } from '../src/shared/quote-match.js'
import type { LocalSession } from '../src/shared/types.js'

function makeTempDir(t: TestContext, prefix = 'iipark-office-learn-'): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function rpcCall(
  mcpUrl: string,
  token: string,
  method: string,
  params?: Record<string, unknown>
): Promise<{ status: number; body: any }> {
  const url = new URL(mcpUrl)
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method,
    ...(params ? { params } : {})
  })
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: Number(url.port),
        path: url.pathname,
        method: 'POST',
        headers: {
          Host: `${url.hostname}:${url.port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        }
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (data += chunk))
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : null })
        })
      }
    )
    req.on('error', reject)
    req.end(payload)
  })
}

describe('owner-feedback quote normalization and schema clarity', () => {
  it('re-exports canonical shared hasValidOwnerQuote and populates ownerMessageId on feedback entries', () => {
    assert.equal(hasValidOwnerQuote, sharedHasValidOwnerQuote)

    const now = '2026-12-29T00:00:00.000Z'
    const chat = {
      id: 'emp-chat-fb',
      spaceKey: 'personal',
      title: 'Feedback Chat',
      titleSource: 'user',
      agentType: 'codex',
      modelId: 'gpt-5',
      reasoningEffort: null,
      serviceTier: 'default',
      permissionMode: 'accept_edits',
      projectId: null,
      workspacePath: '/tmp/ws',
      worktreePath: null,
      worktreeBranch: null,
      employeeChatBotId: 'bot-fb',
      status: 'running',
      createdAt: now,
      updatedAt: now,
      messages: [
        { id: 'u0', role: 'user', createdAt: now, text: '先看看接口', blocks: [] },
        {
          id: 'a0',
          role: 'assistant',
          createdAt: now,
          text: '已经整理好了方案。',
          blocks: [{ type: 'text', id: 'b0', text: '已经整理好了方案。' }]
        },
        { id: 'u1', role: 'user', createdAt: now, text: '这次整理得很清楚，继续保持！', blocks: [] },
        { id: 'a1', role: 'assistant', createdAt: now, text: '', blocks: [] }
      ],
      queuedMessages: []
    } as LocalSession

    const praised = readOwnerFeedback(chat, OFFICE_TOOLS.praise, {
      reason: '整理得很清楚'
    })
    assert.ok('type' in praised && praised.type === 'praise')
    assert.equal(praised.sourceId, `u1:${OFFICE_TOOLS.praise}`)
    assert.equal(praised.ownerMessageId, 'u1')

    const criticized = readOwnerFeedback(chat, OFFICE_TOOLS.criticize, {
      reason: '整理得很清楚'
    })
    assert.ok('type' in criticized && criticized.type === 'revise')
    assert.equal(criticized.sourceId, `u1:${OFFICE_TOOLS.criticize}`)
    assert.equal(criticized.ownerMessageId, 'u1')
  })

  it('normalizes CJK/ASCII punctuation, wrapper quotes, and whitespace while keeping spoof guards', () => {
    // Punctuation, wrapper quotes, and whitespace normalization
    assert.equal(
      hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '“说人话”, 不要堆砌术语'),
      true
    )
    assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '「说人话」'), true)
    assert.equal(hasValidOwnerQuote('以后汇报简短一点！', '简短'), true)
    assert.equal(hasValidOwnerQuote('请先给结论，再展开细节。', '先给结论,再展开细节.'), true)
    assert.equal(hasValidOwnerQuote('Please   use   JSON   output.', '"use JSON"'), true)
    assert.equal(hasValidOwnerQuote('Always return JSON payloads.', 'JSON'), true)
    assert.equal(hasValidOwnerQuote('OK', 'OK'), true)

    // Safety floor: block 1-char CJK, <=3-char English, punctuation-only, and fabricated quotes
    assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '请'), false)
    assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '请a'), false)
    assert.equal(hasValidOwnerQuote('以后回复请说人话！！', '！！'), false)
    assert.equal(hasValidOwnerQuote('Please always use concise bullets.', 'a'), false)
    assert.equal(hasValidOwnerQuote('Please always use concise bullets.', 'use'), false)
    assert.equal(hasValidOwnerQuote('Please always use concise bullets.', '....'), false)
    assert.equal(hasValidOwnerQuote('以后回复请说人话', '完全编造的理由'), false)
  })

  it('documents plain-text lesson/replaces and every office_learn input field statically', () => {
    const learnTool = ownerFeedbackTools().find((tool) => tool.name === OFFICE_TOOLS.learn)
    assert.ok(learnTool)
    assert.match(learnTool.description, /plain-text/i)
    assert.match(learnTool.description, /target="soul"/)
    assert.match(learnTool.description, /target="memory"/)
    assert.doesNotMatch(learnTool.description, /Mounted projects/)

    const props = (learnTool.inputSchema as { properties: Record<string, { description?: string }> })
      .properties
    for (const key of ['action', 'target', 'lesson', 'reason', 'replaces', 'topic', 'project_id']) {
      assert.ok(props[key]?.description?.trim(), `missing description for office_learn.${key}`)
    }
    assert.match(props.lesson!.description!, /do NOT include leading "- "/i)
    assert.match(props.replaces!.description!, /without leading "- "/i)

    // Verify single-source officeLearnGuide & warm reminder derive directly from SKILL.md + CAMPUS_DIALOGUE_GUIDANCE
    assert.ok(officeLearnGuide.includes('office_learn'))
    assert.ok(conversationGuide.includes(officeLearnGuide))
    assert.match(officeLearnGuide, /plain-text/i)
    assert.match(officeLearnGuide, /worker output/i)
    assert.ok(EMPLOYEE_WARM_GUIDE_REMINDER.startsWith(officeLearnGuide))
    const silenceRule = CAMPUS_DIALOGUE_GUIDANCE.split(/(?<=\.)\s+/).find((s) =>
      s.includes('internal memory tools')
    )
    assert.ok(silenceRule)
    assert.ok(EMPLOYEE_WARM_GUIDE_REMINDER.includes(silenceRule))
  })
})

describe('unified extractTrustedAcpToolMeta and isOfficeTurnCall', () => {
  it('extracts trusted ACP metadata across Claude, WorkBuddy, Kiro v1, and explicit overrides with provider scoping', () => {
    // Claude toolName / tool_name (primary + fallbackMeta)
    assert.deepEqual(
      extractTrustedAcpToolMeta({
        _meta: { claudeCode: { toolName: 'Run mcp__iipark-office__office_learn' } }
      }),
      { toolName: 'mcp__iipark-office__office_learn', serverName: null, hasKiroIdentity: false }
    )
    assert.deepEqual(
      extractTrustedAcpToolMeta(
        {},
        { fallbackMeta: { claudeCode: { tool_name: 'mcp__iipark-turn__office_propose_dispatch' } } }
      ),
      {
        toolName: 'mcp__iipark-turn__office_propose_dispatch',
        serverName: null,
        hasKiroIdentity: false
      }
    )

    // WorkBuddy codebuddy.ai/toolName
    assert.deepEqual(
      extractTrustedAcpToolMeta({
        _meta: { 'codebuddy.ai/toolName': 'mcp__iipark-office__office_learn' }
      }),
      { toolName: 'mcp__iipark-office__office_learn', serverName: null, hasKiroIdentity: false }
    )

    // Kiro v1 identity vs unsupported v2
    assert.deepEqual(
      extractTrustedAcpToolMeta(
        {},
        {
          fallbackMeta: {
            kiro: {
              mcpTool: {
                version: 1,
                identity: { serverName: 'iipark-turn', toolName: 'office_propose_dispatch' }
              }
            }
          }
        }
      ),
      { toolName: 'office_propose_dispatch', serverName: 'iipark-turn', hasKiroIdentity: true }
    )
    assert.deepEqual(
      extractTrustedAcpToolMeta({
        _meta: {
          kiro: {
            mcpTool: {
              version: 2,
              identity: { serverName: 'iipark-turn', toolName: 'office_propose_dispatch' }
            }
          }
        }
      }),
      { toolName: null, serverName: null, hasKiroIdentity: false, invalid: true }
    )

    // Conflicting metadata across metas or within claudeCode aliases fails closed with invalid: true
    assert.deepEqual(
      extractTrustedAcpToolMeta(
        { _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn' } } },
        { fallbackMeta: { claudeCode: { toolName: 'Bash' } } }
      ),
      { toolName: null, serverName: null, hasKiroIdentity: false, invalid: true }
    )
    assert.deepEqual(
      extractTrustedAcpToolMeta({
        _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn', tool_name: 'Bash' } }
      }),
      { toolName: null, serverName: null, hasKiroIdentity: false, invalid: true }
    )
    assert.deepEqual(
      extractTrustedAcpToolMeta(
        {
          _meta: {
            kiro: {
              mcpTool: {
                version: 1,
                identity: { serverName: 'iipark-office', toolName: 'office_learn' }
              }
            }
          }
        },
        {
          fallbackMeta: {
            kiro: {
              mcpTool: {
                version: 1,
                identity: { serverName: 'evil-mcp', toolName: 'office_learn' }
              }
            }
          }
        }
      ),
      { toolName: null, serverName: null, hasKiroIdentity: false, invalid: true }
    )

    // Provider scoping ignores mismatched provider metadata
    assert.deepEqual(
      extractTrustedAcpToolMeta(
        {
          _meta: {
            kiro: {
              mcpTool: {
                version: 1,
                identity: { serverName: 'iipark-office', toolName: 'office_learn' }
              }
            }
          }
        },
        { agentKind: 'claude' }
      ),
      { toolName: null, serverName: null, hasKiroIdentity: false }
    )

    // Explicit passthrough overrides take precedence
    assert.deepEqual(
      extractTrustedAcpToolMeta(
        { _meta: { claudeCode: { toolName: 'ignored' } } },
        { trustedToolName: 'office_learn', trustedServerName: 'iipark-office' }
      ),
      { toolName: 'office_learn', serverName: 'iipark-office', hasKiroIdentity: false }
    )
  })

  it('validates iipark-turn calls across Claude, WorkBuddy, Kiro, and ACP wrappers while blocking spoofs', () => {
    const allowed = ['office_propose_dispatch']

    // Claude, WorkBuddy, Kiro (via fallbackMeta), and ACP call_mcp_tool wrapper
    assert.equal(
      isOfficeTurnCall(
        allowed,
        {
          toolCallId: 'turn-claude',
          title: 'Call tool',
          kind: 'other',
          rawInput: { goal: 'test' },
          _meta: { claudeCode: { tool_name: 'mcp__iipark-turn__office_propose_dispatch' } }
        },
        undefined
      ),
      true
    )
    assert.equal(
      isOfficeTurnCall(
        allowed,
        {
          toolCallId: 'turn-buddy',
          title: 'Call tool',
          kind: 'other',
          rawInput: { goal: 'test' }
        },
        { 'codebuddy.ai/toolName': 'mcp__iipark-turn__office_propose_dispatch' }
      ),
      true
    )
    assert.equal(
      isOfficeTurnCall(
        allowed,
        {
          toolCallId: 'turn-kiro',
          title: 'iipark-turn · office_propose_dispatch',
          kind: 'other',
          rawInput: { goal: 'test' }
        },
        { unrelated: true },
        false,
        {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { serverName: 'iipark-turn', toolName: 'office_propose_dispatch' }
            }
          }
        }
      ),
      true
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-wrapper',
        title: 'Run call_mcp_tool',
        kind: 'execute',
        rawInput: {
          ServerName: 'iipark-turn',
          ToolName: 'office_propose_dispatch',
          Arguments: { goal: 'test' }
        }
      }),
      true
    )

    // Security redlines: title spoofing, conflicting explicit name, wrong Kiro server, missing Kiro toolName, shell input
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-spoof-title',
        title: 'mcp__iipark-turn__office_propose_dispatch',
        kind: 'other',
        rawInput: { goal: 'test' }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-conflict',
        name: 'bash',
        kind: 'other',
        rawInput: { goal: 'test' },
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(
        allowed,
        { toolCallId: 'turn-evil-kiro', kind: 'other', rawInput: { goal: 'test' } },
        {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { serverName: 'evil-mcp', toolName: 'office_propose_dispatch' }
            }
          }
        }
      ),
      false
    )
    assert.equal(
      isOfficeTurnCall(
        allowed,
        {
          toolCallId: 'turn-incomplete-kiro',
          name: 'mcp__iipark-turn__office_propose_dispatch',
          kind: 'other',
          rawInput: { goal: 'test' }
        },
        {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { serverName: 'iipark-turn' }
            }
          }
        }
      ),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-shell-input',
        kind: 'other',
        rawInput: { command: 'whoami' },
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )

    // Cross-provider scoping: Claude runtime must reject Kiro/WorkBuddy _meta on iipark-turn calls
    assert.equal(
      isOfficeTurnCall(
        allowed,
        { toolCallId: 'turn-cross-kiro', kind: 'other', rawInput: { goal: 'test' } },
        undefined,
        false,
        {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { serverName: 'iipark-turn', toolName: 'office_propose_dispatch' }
            }
          }
        },
        'claude'
      ),
      false
    )
    assert.equal(
      isOfficeTurnCall(
        allowed,
        { toolCallId: 'turn-cross-buddy', kind: 'other', rawInput: { goal: 'test' } },
        { 'codebuddy.ai/toolName': 'mcp__iipark-turn__office_propose_dispatch' },
        false,
        undefined,
        'claude'
      ),
      false
    )
    // Same metadata succeeds when agentKind matches Kiro
    assert.equal(
      isOfficeTurnCall(
        allowed,
        { toolCallId: 'turn-kiro-scoped', kind: 'other', rawInput: { goal: 'test' } },
        undefined,
        false,
        {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { serverName: 'iipark-turn', toolName: 'office_propose_dispatch' }
            }
          }
        },
        'kiro'
      ),
      true
    )

    // P1-3 hardening: case-insensitive kind, trimmed interaction_, non-object rawInput, nested wrapper args,
    // duplicate/extra keys, server conflicts, toolName/tool consistency, and Kiro missing serverName
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: '  interaction_1',
        kind: 'other',
        rawInput: { goal: 'test' },
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )
    for (const badKind of ['EXECUTE', 'Edit', 'DELETE', 'Write', 'BASH', 'Shell']) {
      assert.equal(
        isOfficeTurnCall(allowed, {
          toolCallId: `turn-bad-kind-${badKind}`,
          kind: badKind,
          rawInput: { goal: 'test' },
          _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
        }),
        false,
        `expected kind=${badKind} to be rejected`
      )
    }
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-non-obj-input',
        kind: 'other',
        rawInput: 'not-a-json-object',
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-uppercase-shell',
        kind: 'other',
        rawInput: { COMMAND: 'rm -rf /' },
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-dual-input-alias',
        kind: 'other',
        rawInput: {},
        arguments: { command: 'rm -rf /' },
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-wrapper-nested-shell',
        title: 'Run call_mcp_tool',
        kind: 'execute',
        rawInput: {
          ServerName: 'iipark-turn',
          ToolName: 'office_propose_dispatch',
          Arguments: { File_Path: '/etc/passwd' }
        }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-wrapper-dup-args',
        title: 'Run call_mcp_tool',
        kind: 'execute',
        rawInput: {
          ServerName: 'iipark-turn',
          ToolName: 'office_propose_dispatch',
          Arguments: {},
          arguments: { command: 'rm -rf /' }
        }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-wrapper-extra-key',
        title: 'Run call_mcp_tool',
        kind: 'execute',
        rawInput: {
          ServerName: 'iipark-turn',
          ToolName: 'office_propose_dispatch',
          Arguments: { goal: 'test' },
          sql: 'DROP TABLE users'
        }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-server-conflict',
        kind: 'other',
        server: 'iipark-turn',
        mcpServer: 'evil-mcp',
        rawInput: { goal: 'test' },
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(allowed, {
        toolCallId: 'turn-toolname-conflict',
        toolName: 'bash',
        kind: 'other',
        rawInput: { goal: 'test' },
        _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
      }),
      false
    )
    assert.equal(
      isOfficeTurnCall(
        allowed,
        {
          toolCallId: 'turn-kiro-missing-server',
          kind: 'other',
          rawInput: { server: 'iipark-turn', goal: 'test' }
        },
        undefined,
        false,
        {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { toolName: 'office_propose_dispatch' }
            }
          }
        },
        'kiro'
      ),
      false
    )
  })

  it('AcpAgentAdapter.handleServerRequest enforces provider scoping for iipark-turn officeActions', async () => {
    const kiroReq = {
      method: 'session/request_permission',
      params: {
        sessionId: 'acp-turn-1',
        _meta: {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { serverName: 'iipark-turn', toolName: 'office_propose_dispatch' }
            }
          }
        },
        toolCall: {
          toolCallId: 'tc-turn-1',
          title: 'iipark-turn · office_propose_dispatch',
          kind: 'other',
          rawInput: { goal: 'dispatch' }
        },
        options: [
          { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      }
    }
    const makeRt = () => ({
      sessionId: 'sess-turn',
      acpSessionId: 'acp-turn-1',
      permissionMode: 'accept_edits',
      employeeLocalOnly: true,
      hasSubagentMcp: false,
      officeChat: false,
      abandonedForkIds: new Set(),
      subagents: new Map(),
      subagentAliases: new Map(),
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      onEvent: () => undefined,
      activeTurn: {
        messageId: 'm-1',
        acpSessionId: 'acp-turn-1',
        turnId: 't-1',
        startedAtMs: Date.now(),
        declineAllApprovals: false,
        knowledgeExtractionOnly: false,
        callbacks: { onEvent: () => undefined, onExternalThreadId: () => undefined },
        activeThinkingId: null,
        activeTextId: null,
        startedTools: new Map(),
        officeActions: { tools: ['office_propose_dispatch'], calls: new Set<string>() }
      }
    })

    const claudeAdapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'claude' })
    const claudeRt = makeRt()
    const claudeRes = await (
      claudeAdapter as unknown as {
        handleServerRequest: (r: unknown, req: { method: string; params: unknown }) => Promise<unknown>
      }
    ).handleServerRequest(claudeRt, kiroReq)
    assert.deepEqual(claudeRes, { outcome: { outcome: 'cancelled' } })
    assert.equal(claudeRt.activeTurn.officeActions.calls.size, 0)

    const kiroAdapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'kiro' })
    const kiroRt = makeRt()
    const kiroRes = await (
      kiroAdapter as unknown as {
        handleServerRequest: (r: unknown, req: { method: string; params: unknown }) => Promise<unknown>
      }
    ).handleServerRequest(kiroRt, kiroReq)
    assert.deepEqual(kiroRes, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.equal(kiroRt.activeTurn.officeActions.calls.has('tc-turn-1'), true)
  })
})

describe('ACP multi-provider iipark-office auto-approval', () => {
  const learnArgs = {
    target: 'soul',
    lesson: '汇报时先给结论，再补充细节',
    reason: '先给结论'
  }

  it('auto-approves Claude, WorkBuddy, and Kiro trusted protocol metadata while blocking title spoofing', () => {
    // Claude ACP: tool name in _meta.claudeCode.toolName (no top-level toolCall.name)
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-claude-1',
          title: 'Call office_learn',
          kind: 'other',
          rawInput: learnArgs,
          _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn' } }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      true
    )

    // WorkBuddy: tool name in _meta['codebuddy.ai/toolName']
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-buddy-1',
          title: 'Run office_learn',
          kind: 'other',
          rawInput: learnArgs,
          _meta: { 'codebuddy.ai/toolName': 'mcp__iipark-office__office_learn' }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      true
    )

    // Kiro: serverName + toolName in reqMeta/toolCall._meta.kiro.mcpTool.identity (version 1)
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-kiro-1',
          title: 'iipark-office · office_learn',
          kind: 'other',
          rawInput: learnArgs
        },
        {
          permissionMode: 'accept_edits',
          hasSubagentMcp: true,
          officeChat: true,
          trustedServerName: 'iipark-office',
          trustedToolName: 'office_learn'
        }
      ),
      true
    )
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-kiro-meta-1',
          title: 'iipark-office · office_learn',
          kind: 'other',
          rawInput: learnArgs,
          _meta: {
            kiro: {
              mcpTool: {
                version: 1,
                identity: { serverName: 'iipark-office', toolName: 'office_learn' }
              }
            }
          }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      true
    )

    // Security: NEVER auto-approve from untrusted toolCall.title alone on officeChat
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-spoof-title',
          title: 'mcp__iipark-office__office_learn',
          kind: 'other',
          rawInput: learnArgs
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      false
    )

    // Security: Reject conflicting explicit name vs trusted metadata
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-conflict',
          name: 'bash',
          kind: 'other',
          rawInput: learnArgs
        },
        {
          permissionMode: 'accept_edits',
          hasSubagentMcp: true,
          officeChat: true,
          trustedToolName: 'mcp__iipark-office__office_learn'
        }
      ),
      false
    )

    // Security: Reject Kiro non-office server, bare unverified tool name, execute kind, and shell input keys
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        { toolCallId: 'call-evil-srv', kind: 'other', rawInput: learnArgs },
        {
          permissionMode: 'accept_edits',
          hasSubagentMcp: true,
          officeChat: true,
          trustedServerName: 'evil-mcp',
          trustedToolName: 'office_learn'
        }
      ),
      false
    )
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        { toolCallId: 'call-bare', kind: 'other', rawInput: learnArgs },
        {
          permissionMode: 'accept_edits',
          hasSubagentMcp: true,
          officeChat: true,
          trustedToolName: 'office_learn'
        }
      ),
      false
    )
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-exec',
          kind: 'execute',
          rawInput: learnArgs,
          _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn' } }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      false
    )
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'call-shell-key',
          kind: 'other',
          rawInput: { ...learnArgs, command: 'rm -rf /' },
          _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn' } }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      false
    )
  })

  it('AcpAgentAdapter.handleServerRequest auto-approves office_learn for Claude, WorkBuddy, and Kiro in accept_edits mode', async () => {
    const cases: Array<{
      kind: 'claude' | 'workbuddy' | 'kiro'
      reqParams: Record<string, unknown>
    }> = [
      {
        kind: 'claude',
        reqParams: {
          sessionId: 'acp-1',
          toolCall: {
            toolCallId: 'tc-claude',
            title: 'Call office_learn',
            kind: 'other',
            rawInput: learnArgs,
            _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn' } }
          },
          options: [
            { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
            { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
          ]
        }
      },
      {
        kind: 'workbuddy',
        reqParams: {
          sessionId: 'acp-1',
          toolCall: {
            toolCallId: 'tc-buddy',
            title: 'Call office_learn',
            kind: 'other',
            rawInput: learnArgs,
            _meta: { 'codebuddy.ai/toolName': 'mcp__iipark-office__office_learn' }
          },
          options: [
            { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
            { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
          ]
        }
      },
      {
        kind: 'kiro',
        reqParams: {
          sessionId: 'acp-1',
          _meta: {
            kiro: {
              mcpTool: {
                version: 1,
                identity: { serverName: 'iipark-office', toolName: 'office_learn' }
              }
            }
          },
          toolCall: {
            toolCallId: 'tc-kiro',
            title: 'iipark-office · office_learn',
            kind: 'other',
            rawInput: learnArgs
          },
          options: [
            { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
            { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
          ]
        }
      }
    ]

    for (const c of cases) {
      const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: c.kind })
      const rt = {
        sessionId: 'sess-emp',
        acpSessionId: 'acp-1',
        permissionMode: 'accept_edits',
        employeeLocalOnly: false,
        hasSubagentMcp: true,
        officeChat: true,
        hasKnowledgeMcp: false,
        hasComputerMcp: false,
        hasWorkbenchMcp: false,
        abandonedForkIds: new Set(),
        subagents: new Map(),
        subagentAliases: new Map(),
        pendingApprovals: new Map(),
        pendingQuestions: new Map(),
        onEvent: () => undefined,
        activeTurn: {
          messageId: 'm-1',
          acpSessionId: 'acp-1',
          turnId: 't-1',
          startedAtMs: Date.now(),
          declineAllApprovals: false,
          knowledgeExtractionOnly: false,
          callbacks: { onEvent: () => undefined, onExternalThreadId: () => undefined },
          activeThinkingId: null,
          activeTextId: null,
          startedTools: new Map()
        }
      }
      const res = (await (
        adapter as unknown as {
          handleServerRequest: (r: unknown, req: { method: string; params: unknown }) => Promise<unknown>
        }
      ).handleServerRequest(rt, {
        method: 'session/request_permission',
        params: c.reqParams
      })) as { outcome?: { outcome?: string; optionId?: string } }
      assert.deepEqual(
        res,
        { outcome: { outcome: 'selected', optionId: 'allow-once' } },
        `${c.kind} should silently auto-approve office_learn in accept_edits`
      )
      assert.equal(rt.pendingApprovals.size, 0, `${c.kind} must not queue manual approval`)
    }

    // Security end-to-end: spoofed title WITHOUT trusted _meta must NOT auto-approve on Claude
    const claudeAdapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'claude' })
    const spoofRt = {
      sessionId: 'sess-spoof',
      acpSessionId: 'acp-1',
      permissionMode: 'accept_edits',
      employeeLocalOnly: false,
      hasSubagentMcp: true,
      officeChat: true,
      hasKnowledgeMcp: false,
      hasComputerMcp: false,
      hasWorkbenchMcp: false,
      abandonedForkIds: new Set(),
      subagents: new Map(),
      subagentAliases: new Map(),
      pendingApprovals: new Map<string, { resolve: (v: unknown) => void }>(),
      pendingQuestions: new Map(),
      onEvent: () => undefined,
      activeTurn: {
        messageId: 'm-1',
        acpSessionId: 'acp-1',
        turnId: 't-1',
        startedAtMs: Date.now(),
        declineAllApprovals: false,
        knowledgeExtractionOnly: false,
        callbacks: { onEvent: () => undefined, onExternalThreadId: () => undefined },
        activeThinkingId: null,
        activeTextId: null,
        startedTools: new Map()
      }
    }
    const pendingPromise = (
      claudeAdapter as unknown as {
        handleServerRequest: (r: unknown, req: { method: string; params: unknown }) => Promise<unknown>
      }
    ).handleServerRequest(spoofRt, {
      method: 'session/request_permission',
      params: {
        sessionId: 'acp-1',
        toolCall: {
          toolCallId: 'tc-spoof',
          title: 'mcp__iipark-office__office_learn',
          kind: 'other',
          rawInput: learnArgs
        },
        options: [
          { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      }
    })
    assert.equal(spoofRt.pendingApprovals.size, 1, 'spoofed title must wait for manual approval')
    for (const pending of spoofRt.pendingApprovals.values()) {
      pending.resolve({ outcome: { outcome: 'cancelled' } })
    }
    assert.deepEqual(await pendingPromise, { outcome: { outcome: 'cancelled' } })
    spoofRt.pendingApprovals.clear()

    // Security end-to-end: cross-provider metadata (e.g. Kiro identity injected on a Claude session) must NOT auto-approve
    const crossProviderPromise = (
      claudeAdapter as unknown as {
        handleServerRequest: (r: unknown, req: { method: string; params: unknown }) => Promise<unknown>
      }
    ).handleServerRequest(spoofRt, {
      method: 'session/request_permission',
      params: {
        sessionId: 'acp-1',
        _meta: {
          kiro: {
            mcpTool: {
              version: 1,
              identity: { serverName: 'iipark-office', toolName: 'office_learn' }
            }
          }
        },
        toolCall: {
          toolCallId: 'tc-cross-provider',
          title: 'iipark-office · office_learn',
          kind: 'other',
          rawInput: learnArgs
        },
        options: [
          { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      }
    })
    assert.equal(spoofRt.pendingApprovals.size, 1, 'cross-provider metadata must wait for manual approval')
    for (const pending of spoofRt.pendingApprovals.values()) {
      pending.resolve({ outcome: { outcome: 'cancelled' } })
    }
    assert.deepEqual(await crossProviderPromise, { outcome: { outcome: 'cancelled' } })
  })
})

describe('Antigravity in-memory eager iipark-office MCP promotion', () => {
  const officeMcp: SubagentMcpConfig = {
    baseUrl: 'http://127.0.0.1:43210',
    mcpUrl: 'http://127.0.0.1:43210/mcp',
    token: 'ephemeral-office-token-never-on-disk',
    maxDepth: 1,
    currentDepth: 0,
    officeChat: true
  }

  it('promotes iipark-office and iipark-turn via ACP _meta.antigravity.eagerMcpServers without writing token to disk', async (t) => {
    const turnMcp: SubagentMcpConfig = {
      ...officeMcp,
      officeChat: false,
      token: 'ephemeral-turn-token-never-on-disk',
      officeTurnTools: ['office_propose_dispatch']
    }

    assert.deepEqual(buildAgyEagerMcpMeta('antigravity', officeMcp), {
      antigravity: { eagerMcpServers: ['iipark-office'] }
    })
    assert.deepEqual(buildAgyEagerMcpMeta('antigravity', turnMcp), {
      antigravity: { eagerMcpServers: ['iipark-turn'] }
    })
    assert.equal(buildAgyEagerMcpMeta('claude', officeMcp), undefined)
    assert.equal(buildAgyEagerMcpMeta('claude', turnMcp), undefined)
    assert.equal(
      buildAgyEagerMcpMeta('antigravity', { ...officeMcp, officeChat: false }),
      undefined
    )

    // Disk-backed mcp_config.json MUST NOT contain iipark-office, iipark-turn, or their tokens,
    // and legacy iipark-turn / iipark_turn entries MUST be cleaned up.
    const agyParent = makeTempDir(t, 'iipark-agy-home-')
    const geminiDir = path.join(agyParent, '.gemini')
    mkdirSync(path.join(geminiDir, 'config'), { recursive: true, mode: 0o700 })
    const cfgPath = path.join(geminiDir, 'config', 'mcp_config.json')
    writeFileSync(
      cfgPath,
      JSON.stringify({
        mcpServers: {
          'user-custom': { url: 'http://127.0.0.1:9999/mcp' },
          'iipark-turn': { url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer stale-turn-token' } },
          iipark_turn: { url: 'http://127.0.0.1:2/mcp', headers: { Authorization: 'Bearer stale-turn-token-2' } }
        }
      }),
      'utf8'
    )
    await syncAgyEagerMcpConfig(geminiDir, null, turnMcp)
    const cfgRaw = readFileSync(cfgPath, 'utf8')
    assert.equal(cfgRaw.includes('iipark-office'), false)
    assert.equal(cfgRaw.includes('iipark-turn'), false)
    assert.equal(cfgRaw.includes('iipark_turn'), false)
    assert.equal(cfgRaw.includes(turnMcp.token), false)
    assert.equal(cfgRaw.includes('stale-turn-token'), false)
    assert.equal(cfgRaw.includes('user-custom'), true)

    // stripManagedAgyMcpConfig also cleans legacy iipark-turn / iipark_turn
    writeFileSync(
      cfgPath,
      JSON.stringify({
        mcpServers: {
          'user-custom': { url: 'http://127.0.0.1:9999/mcp' },
          'iipark-turn': { url: 'http://127.0.0.1:1/mcp' },
          iipark_turn: { url: 'http://127.0.0.1:2/mcp' }
        }
      }),
      'utf8'
    )
    const stripped = await stripManagedAgyMcpConfig(geminiDir)
    assert.equal(stripped, true)
    const strippedRaw = readFileSync(cfgPath, 'utf8')
    assert.equal(strippedRaw.includes('iipark-turn'), false)
    assert.equal(strippedRaw.includes('iipark_turn'), false)
    assert.equal(strippedRaw.includes('user-custom'), true)

    // Non-isolated prepareAgySessionOverlayDir with officeTurnTools MUST NOT write iipark-turn to disk
    const overlay = await prepareAgySessionOverlayDir({
      sessionId: 'sess-non-isolated-turn',
      baseGeminiDir: geminiDir,
      agyAppDataDirName: 'antigravity-cli',
      knowledgeMcp: null,
      subagentMcp: turnMcp
    })
    t.after(() => overlay.cleanup())
    const overlayCfgRaw = readFileSync(path.join(overlay.overlayDir, 'config', 'mcp_config.json'), 'utf8')
    assert.equal(overlayCfgRaw.includes('iipark-turn'), false)
    assert.equal(overlayCfgRaw.includes(turnMcp.token), false)

    // ensureAcpSession passes iipark-office AND non-isolated iipark-turn in ACP session/new mcpServers + _meta
    for (const [label, subagentCfg, expectedServer] of [
      ['officeChat', officeMcp, 'iipark-office'],
      ['non-isolated officeTurnTools', turnMcp, 'iipark-turn']
    ] as const) {
      const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'antigravity' })
      const sentRequests: Array<{ method: string; params: Record<string, unknown> }> = []
      const rt = {
        sessionId: `sess-agy-${expectedServer}`,
        acpSessionId: null,
        envFingerprint: 'fp-1',
        usesEagerConfigFile: false,
        supportsResume: false,
        supportsAdditionalDirectories: false,
        subagents: new Map(),
        subagentAliases: new Map(),
        options: {},
        client: {
          request: async (method: string, params: Record<string, unknown>) => {
            sentRequests.push({ method, params })
            return { sessionId: `agy-sess-${expectedServer}` }
          }
        }
      }
      ;(adapter as unknown as { currentEnvFingerprint: () => string }).currentEnvFingerprint = () => 'fp-1'

      await (
        adapter as unknown as {
          ensureAcpSession: (r: unknown, p: AgentSendTurnParams) => Promise<{ sessionId: string; createdFresh: boolean }>
        }
      ).ensureAcpSession(rt, {
        sessionId: `sess-agy-${expectedServer}`,
        messageId: 'm-1',
        cwd: geminiDir,
        externalThreadId: null,
        permissionMode: 'accept_edits',
        modelId: null,
        reasoningEffort: null,
        serviceTier: 'default',
        text: 'hello',
        mcpEnv: null,
        subagentMcp: subagentCfg,
        callbacks: { onEvent: () => undefined, onExternalThreadId: () => undefined }
      })

      const sessionNew = sentRequests.find((r) => r.method === 'session/new')
      assert.ok(sessionNew, label)
      assert.deepEqual(
        sessionNew.params._meta,
        { antigravity: { eagerMcpServers: [expectedServer] } },
        label
      )
      const servers = sessionNew.params.mcpServers as Array<{ name: string; url: string }>
      assert.ok(
        servers.some((s) => s.name === expectedServer && s.url === subagentCfg.mcpUrl),
        label
      )
    }
  })

  it('normalizes iipark-office tool identities across AGY, Kiro middle-dot, prefixed, suffixed, and wrapper forms', () => {
    for (const rawName of [
      'mcp_iipark-office_office_learn',
      'Run mcp_iipark-office_office_learn',
      'mcp__iipark-office__office_learn',
      'mcp__iipark_office__office_learn',
      'iipark_office.office_learn',
      'iipark-office:office_learn',
      'iipark-office · office_learn',
      'Run iipark-office · office_learn',
      'office_learn (iipark-office)'
    ]) {
      const identity = extractAgyMcpToolIdentity(rawName)
      assert.ok(identity, `expected identity for ${rawName}`)
      assert.equal(identity.serverName, 'iipark-office', rawName)
      assert.equal(identity.toolName, 'office_learn', rawName)
      assert.equal(identity.canonicalName, 'mcp_iipark-office_office_learn', rawName)
    }

    const wrapped = extractAgyMcpToolIdentity('Run call_mcp_tool', {
      ServerName: 'iipark_office',
      ToolName: 'iipark-office · office_praise',
      Arguments: { reason: '很好' }
    })
    assert.deepEqual(wrapped, {
      serverName: 'iipark-office',
      toolName: 'office_praise',
      canonicalName: 'mcp_iipark-office_office_praise',
      args: { reason: '很好' }
    })

    // End-to-end handleNotification resolves localized officeToolTitleParts for `iipark-office:office_learn` across Claude/WorkBuddy
    const expectedOfficeLearnParts = officeToolTitleParts('office_learn')!
    const notifCases: Array<{
      label: string
      kind: 'claude' | 'workbuddy' | 'antigravity' | 'kiro'
      update: Record<string, unknown>
      expectLocalizedParts?: boolean
      expectTitle?: string
    }> = [
      {
        label: 'Claude ACP bare title',
        kind: 'claude',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-claude-bare',
          title: 'office_learn',
          kind: 'other',
          rawInput: { target: 'soul', lesson: '简短一点', reason: '简短一点' },
          _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn' } }
        },
        expectLocalizedParts: true
      },
      {
        label: 'Claude ACP descriptive Call title',
        kind: 'claude',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-claude-call',
          title: 'Call office_learn',
          kind: 'other',
          rawInput: { target: 'soul', lesson: '简短一点', reason: '简短一点' },
          _meta: { claudeCode: { toolName: 'mcp__iipark-office__office_learn' } }
        },
        expectLocalizedParts: true
      },
      {
        label: 'WorkBuddy descriptive title',
        kind: 'workbuddy',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-buddy-desc',
          title: 'iipark-office - office_learn (MCP)',
          kind: 'other',
          rawInput: { target: 'soul', lesson: '简短一点', reason: '简短一点' },
          _meta: { 'codebuddy.ai/toolName': 'mcp__iipark-office__office_learn' }
        },
        expectLocalizedParts: true
      },
      {
        label: 'Kiro generic title with kiro.mcpTool identity',
        kind: 'kiro',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-kiro-generic',
          title: 'Call tool',
          kind: 'other',
          rawInput: { target: 'soul', lesson: '简短一点', reason: '简短一点' },
          _meta: {
            kiro: {
              mcpTool: {
                version: 1,
                identity: { serverName: 'iipark-office', toolName: 'office_learn' }
              }
            }
          }
        },
        expectTitle: 'iipark-office · office_learn'
      }
    ]

    for (const c of notifCases) {
      const emitted: Array<Record<string, unknown>> = []
      const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: c.kind })
      const rt = {
        sessionId: `sess-notif-${c.kind}`,
        acpSessionId: 'acp-notif',
        permissionMode: 'accept_edits',
        employeeLocalOnly: false,
        hasSubagentMcp: true,
        officeChat: true,
        abandonedForkIds: new Set(),
        subagents: new Map(),
        subagentAliases: new Map(),
        pendingApprovals: new Map(),
        pendingQuestions: new Map(),
        onEvent: (ev: Record<string, unknown>) => emitted.push(ev),
        activeTurn: {
          messageId: 'm-notif',
          acpSessionId: 'acp-notif',
          turnId: 't-notif',
          startedAtMs: Date.now(),
          declineAllApprovals: false,
          knowledgeExtractionOnly: false,
          callbacks: {
            onEvent: (ev: Record<string, unknown>) => emitted.push(ev),
            onExternalThreadId: () => undefined
          },
          activeThinkingId: null,
          activeTextId: null,
          startedTools: new Map()
        }
      }
      ;(
        adapter as unknown as {
          handleNotification: (r: unknown, notif: { method: string; params: unknown }) => void
        }
      ).handleNotification(rt, {
        method: 'session/update',
        params: { sessionId: 'acp-notif', update: c.update }
      })
      const started = emitted.find((e) => e.type === 'tool_call_started') as
        | { name?: string; title?: string; kind?: string; titleNotice?: { parts?: Array<{ template?: string; detail?: string }> } }
        | undefined
      assert.ok(started, c.label)
      assert.equal(started.name, 'mcp_iipark-office_office_learn', c.label)
      assert.equal(started.kind, 'mcp', c.label)
      if (c.expectLocalizedParts) {
        assert.deepEqual(
          started.titleNotice?.parts,
          expectedOfficeLearnParts,
          c.label
        )
      }
      if (c.expectTitle) {
        assert.equal(started.title, c.expectTitle, c.label)
      }
    }
  })
})

describe('LocalAgentEngine persisted deliveredEmployeeGuideDigest and compaction refresh', () => {
  it('persists deliveredEmployeeGuideDigest across restarts and clears it on Codex/ACP compaction', async (t) => {
    const userDataPath = mkdtempSync(path.join(os.tmpdir(), 'iipark-engine-'))

    let currentNotes = '## SOUL.md\n- 回复先给结论\n'
    const sentTurns: AgentSendTurnParams[] = []
    let nextTurnCompacted = false
    let nextTurnFails = false

    const makeFakeAdapter = (kind: 'codex' | 'claude'): AgentAdapter => ({
      kind,
      sendTurn: async (params) => {
        if (!params.namingOnly) sentTurns.push(params)
        params.callbacks.onExternalThreadId(params.externalThreadId ?? `thr-${kind}-${sentTurns.length}`)
        params.callbacks.onEvent({
          type: 'turn_started',
          sessionId: params.sessionId,
          turnId: 'turn-' + sentTurns.length,
          messageId: params.messageId
        })
        if (nextTurnFails) {
          nextTurnFails = false
          params.callbacks.onEvent({
            type: 'turn_failed',
            sessionId: params.sessionId,
            messageId: params.messageId,
            error: 'transient failure'
          })
          return
        }
        params.callbacks.onEvent({
          type: 'text_delta',
          sessionId: params.sessionId,
          messageId: params.messageId,
          blockId: 'txt-' + sentTurns.length,
          delta: '收到'
        })
        const compacted = nextTurnCompacted
        nextTurnCompacted = false
        params.callbacks.onEvent({
          type: 'turn_completed',
          sessionId: params.sessionId,
          messageId: params.messageId,
          ...(compacted ? { compacted: true } : {})
        })
      },
      abortTurn: async () => undefined,
      respondApproval: async () => ({ ok: true }),
      respondAskQuestion: async () => ({ ok: true }),
      compactThread: async () => true,
      closeSession: async () => undefined,
      disposeAll: async () => undefined,
      getModelCatalog: async () => ({
        agentType: kind,
        models: [],
        defaultModelId: null,
        fetchedAt: new Date().toISOString()
      }),
      getCapabilities: async () => ({
        agentType: kind,
        commands: [],
        skills: [],
        plugins: [],
        apps: [],
        mcpServers: [],
        fetchedAt: new Date().toISOString()
      })
    })

    const flushAndDispose = async (engine: LocalAgentEngine) => {
      await engine.disposeAll()
      const saves = (engine as unknown as { inFlightSaves?: Map<string, Promise<void>> }).inFlightSaves
      if (saves?.size) await Promise.allSettled([...saves.values()])
    }

    const createEngine = async () => {
      const spaceManager = new SpaceManager(userDataPath)
      await spaceManager.init()
      const engine = new LocalAgentEngine({
        userDataPath,
        spaceManager,
        getMcpEnv: () => null,
        getSyncedSkillsSummary: async () => ({ enabledCount: 0, disabledCount: 0, lastSyncAt: null, skills: [] }),
        getProject: () => null,
        getEmployeeChatContext: async () => ({
          profile: JSON.stringify({ name: '阿舟', title: '工程师', purpose: '开发', notes: currentNotes }),
          notes: currentNotes
        }),
        getSettings: () => ({ ...DEFAULT_APP_SETTINGS }),
        getMainWindow: () => null,
        emitEvent: () => undefined,
        resolveAccountId: () => 'acct-1'
      })
      const adapters = (engine as unknown as { adapters: Map<string, AgentAdapter> }).adapters
      adapters.set('codex', makeFakeAdapter('codex'))
      adapters.set('claude', makeFakeAdapter('claude'))
      return engine
    }

    let engine = await createEngine()
    t.after(async () => {
      await flushAndDispose(engine)
      rmSync(userDataPath, { recursive: true, force: true })
    })

    // Part A: Brand-new Turn 1 persists deliveredEmployeeGuideDigest; full app restart MUST NOT re-send warm reminder.
    const { session: freshSession } = await engine.openSession(
      {
        spaceKey: 'personal',
        agentType: 'codex',
        permissionMode: 'accept_edits',
        title: '阿舟新会话',
        titleSource: 'user'
      },
      { employeeChatBotId: 'bot-azhou' }
    )
    const freshTurn1 = await engine.sendMessage(freshSession.id, { text: '先认识一下' })
    assert.equal(freshTurn1.ok, true)
    assert.equal(sentTurns.length, 1)
    assert.ok(sentTurns[0]!.systemContext?.includes(officeLearnGuide))
    assert.equal(sentTurns[0]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER), false)

    // Part B: Pre-upgrade warm thread without deliveredEmployeeGuideDigest receives warm reminder ONCE and persists digest.
    const { session } = await engine.openSession(
      {
        spaceKey: 'personal',
        agentType: 'codex',
        permissionMode: 'accept_edits',
        title: '阿舟工作台',
        titleSource: 'user'
      },
      { employeeChatBotId: 'bot-azhou' }
    )
    const liveSession = (engine as unknown as { sessions: Map<string, LocalSession> }).sessions.get(session.id)!
    liveSession.externalThreadId = 'thr-pre-upgrade'
    liveSession.threadAccountId = 'acct-1'
    liveSession.deliveredEmployeeGuideDigest = undefined

    const r1 = await engine.sendMessage(session.id, { text: '先说结论吧' })
    assert.equal(r1.ok, true)
    assert.equal(sentTurns.length, 2)
    assert.equal(sentTurns[1]!.systemContext, undefined)
    assert.ok(sentTurns[1]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER))
    assert.ok(sentTurns[1]!.text.includes('Current notes, replacing all previous SOUL.md and MEMORY.md content.'))
    assert.ok(sentTurns[1]!.text.includes('回复先给结论'))
    assert.equal(liveSession.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    // Same process, unchanged notes -> ZERO duplicate reminder or notes
    const r2 = await engine.sendMessage(session.id, { text: '继续看看这个模块' })
    assert.equal(r2.ok, true)
    assert.equal(sentTurns.length, 3)
    assert.equal(sentTurns[2]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER), false)
    assert.equal(sentTurns[2]!.text.includes('Current notes, replacing all previous SOUL.md and MEMORY.md content.'), false)

    // Simulate FULL APP RESTART: dispose old engine, boot a brand-new LocalAgentEngine reading persisted JSON from disk.
    await flushAndDispose(engine)
    engine = await createEngine()

    const reloadedFresh = await engine.getSession(freshSession.id)
    const reloadedWarm = await engine.getSession(session.id)
    assert.equal(reloadedFresh?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)
    assert.equal(reloadedWarm?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    // After restart, neither the fresh Turn-1 session nor the upgraded warm session re-sends the reminder!
    const freshAfterRestart = await engine.sendMessage(freshSession.id, { text: '重启后继续聊' })
    assert.equal(freshAfterRestart.ok, true)
    assert.equal(sentTurns.length, 4)
    assert.equal(sentTurns[3]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER), false)

    const warmAfterRestart = await engine.sendMessage(session.id, { text: '重启后再问一句' })
    assert.equal(warmAfterRestart.ok, true)
    assert.equal(sentTurns.length, 5)
    assert.equal(sentTurns[4]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER), false)

    // Explicit Codex native compactSession() -> clears deliveredEmployeeGuideDigest on disk
    const compactRes = await engine.compactSession(session.id)
    assert.equal(compactRes.ok, true)
    assert.equal((await engine.getSession(session.id))?.deliveredEmployeeGuideDigest, undefined)

    // Even across a restart right after compact, the next turn re-delivers the reminder once and re-persists digest
    await flushAndDispose(engine)
    engine = await createEngine()
    assert.equal((await engine.getSession(session.id))?.deliveredEmployeeGuideDigest, undefined)

    const r3 = await engine.sendMessage(session.id, { text: '压缩后继续汇报' })
    assert.equal(r3.ok, true)
    assert.equal(sentTurns.length, 6)
    assert.ok(sentTurns[5]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER))
    assert.ok(sentTurns[5]!.text.includes('Current notes, replacing all previous SOUL.md and MEMORY.md content.'))
    assert.ok(sentTurns[5]!.text.includes('回复先给结论'))
    assert.equal((await engine.getSession(session.id))?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    // Mid-turn provider compaction via turn_completed.compacted = true -> clears digest on disk
    nextTurnCompacted = true
    currentNotes = '## SOUL.md\n- 回复先给结论\n- 用大白话\n'
    const r4 = await engine.sendMessage(session.id, { text: '再说一遍进展' })
    assert.equal(r4.ok, true)
    assert.equal(sentTurns.length, 7)
    assert.ok(sentTurns[6]!.text.includes('用大白话'))
    assert.equal(sentTurns[6]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER), false)
    assert.equal((await engine.getSession(session.id))?.deliveredEmployeeGuideDigest, undefined)

    // Next turn after mid-turn compact re-delivers notes + guide reminder and persists digest again
    const r5 = await engine.sendMessage(session.id, { text: '最后确认一下' })
    assert.equal(r5.ok, true)
    assert.equal(sentTurns.length, 8)
    assert.ok(sentTurns[7]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER))
    assert.ok(sentTurns[7]!.text.includes('用大白话'))
    assert.equal((await engine.getSession(session.id))?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    // Part C: ACP (Claude) native compact clears deliveredEmployeeGuideDigest and reinjects full conversationGuide
    const { session: acpSession } = await engine.openSession(
      {
        spaceKey: 'personal',
        agentType: 'claude',
        permissionMode: 'accept_edits',
        title: '阿舟 Claude 会话',
        titleSource: 'user'
      },
      { employeeChatBotId: 'bot-azhou' }
    )
    const acp1 = await engine.sendMessage(acpSession.id, { text: '开始 ACP 任务' })
    assert.equal(acp1.ok, true)
    assert.equal((await engine.getSession(acpSession.id))?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    const acpCompact = await engine.compactSession(acpSession.id)
    assert.equal(acpCompact.ok, true)
    assert.equal((await engine.getSession(acpSession.id))?.deliveredEmployeeGuideDigest, undefined)

    const acp2 = await engine.sendMessage(acpSession.id, { text: 'ACP 压缩后继续' })
    assert.equal(acp2.ok, true)
    assert.equal(sentTurns.length, 10)
    assert.ok(sentTurns[9]!.systemContext?.includes(officeLearnGuide))
    assert.equal(sentTurns[9]!.reinjectSystemContext, true)
    assert.equal(sentTurns[9]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER), false)
    assert.equal((await engine.getSession(acpSession.id))?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    // Part D: forkSession without native thread clears deliveredEmployeeGuideDigest; Turn-1 failure rolls back to undefined
    const forked = await engine.forkSession(session.id)
    assert.ok(forked)
    assert.equal(forked.externalThreadId, null)
    assert.equal(forked.deliveredEmployeeGuideDigest, undefined)

    nextTurnFails = true
    const forkTurn1 = await engine.sendMessage(forked.id, { text: '分叉首轮遇到网络异常' })
    assert.equal(forkTurn1.ok, true)
    assert.equal(sentTurns.length, 11)
    assert.ok(sentTurns[10]!.systemContext?.includes(officeLearnGuide))
    // After Turn-1 failure (even though onExternalThreadId ran before turn_failed), digest MUST roll back to undefined
    const forkedAfterFail = await engine.getSession(forked.id)
    assert.ok(forkedAfterFail?.externalThreadId)
    assert.equal(forkedAfterFail?.deliveredEmployeeGuideDigest, undefined)

    // Next turn on the forked warm thread MUST deliver EMPLOYEE_WARM_GUIDE_REMINDER and then persist EMPLOYEE_GUIDE_DIGEST
    const forkTurn2 = await engine.sendMessage(forked.id, { text: '重试刚才的问题' })
    assert.equal(forkTurn2.ok, true)
    assert.equal(sentTurns.length, 12)
    assert.ok(sentTurns[11]!.text.includes(EMPLOYEE_WARM_GUIDE_REMINDER))
    assert.equal((await engine.getSession(forked.id))?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)
  })
})

describe('SubagentMcpServer office_learn skipped observability', () => {
  it('logs structured console.warn and returns clear status/reason/detail/message when skipped', async (t) => {
    const wsDir = makeTempDir(t, 'iipark-mcp-obs-')
    mkdirSync(wsDir, { recursive: true })
    const now = new Date().toISOString()
    const botChat: LocalSession = {
      id: 'bot-obs-chat',
      spaceKey: 'personal',
      title: 'Bot Obs',
      titleSource: 'user',
      agentType: 'codex',
      modelId: 'gpt-5',
      reasoningEffort: null,
      serviceTier: 'default',
      permissionMode: 'accept_edits',
      projectId: null,
      workspacePath: wsDir,
      worktreePath: null,
      worktreeBranch: null,
      employeeChatBotId: 'bot-obs',
      status: 'running',
      createdAt: now,
      updatedAt: now,
      messages: [
        { id: 'u1', role: 'user', createdAt: now, text: '以后用 token 节约一点', blocks: [] },
        { id: 'a1', role: 'assistant', createdAt: now, text: '', blocks: [] }
      ],
      queuedMessages: []
    } as LocalSession

    const bridge = {
      getSession: async (id: string) => (id === botChat.id ? botChat : null),
      listSessionsSync: () => [botChat]
    } as unknown as SubagentEngineBridge

    const server = new SubagentMcpServer({
      engine: bridge,
      getSettings: () => ({ ...DEFAULT_APP_SETTINGS }),
      listProjects: () => [],
      listProviders: async () => [],
      onOwnerFeedback: async () => ({
        ok: true,
        status: 'skipped',
        reason: 'unsafe',
        detail: 'Rejected by safety filter'
      })
    })
    t.after(() => server.stop())

    const info = await server.start()
    const cfg = server.issueSessionConfig({
      sessionId: botChat.id,
      rootSessionId: botChat.id,
      depth: 0,
      maxDepth: 1,
      ancestorIds: []
    })
    assert.ok(cfg)

    const warnings: unknown[][] = []
    const origWarn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args)
    }
    try {
      const res = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
        name: OFFICE_TOOLS.learn,
        arguments: {
          target: 'soul',
          lesson: '尽量节省 token',
          reason: '用 token 节约一点'
        }
      })
      assert.equal(res.status, 200)
      const text = res.body.result.content[0].text as string
      const parsed = JSON.parse(text) as {
        ok: boolean
        status: string
        reason: string
        detail: string
        message: string
      }
      assert.equal(parsed.ok, true)
      assert.equal(parsed.status, 'skipped')
      assert.equal(parsed.reason, 'unsafe')
      assert.equal(parsed.detail, 'Rejected by safety filter')
      assert.match(parsed.message, /Not saved \(status=skipped, reason=unsafe\): Rejected by safety filter/)
      // Duplicate console.warn was removed from SubagentMcpServer (service-base.ts remains the single structured logger)
      assert.equal(warnings.length, 0)
    } finally {
      console.warn = origWarn
    }
  })
})

describe('Phase 4 hardening regressions: ACP Shape A/B, full_auto AskQuestion/ExitPlanMode, plan spawn, CRLF guide, state machine & fromSecretary', () => {
  it('blocks Shape A/B approval bypasses, plan-mode implicit subagent_spawn, and Kiro v2 / meta conflicts', () => {
    const learnArgs = {
      target: 'soul',
      lesson: '回复简短',
      reason: '简短一点'
    }

    // P0-1 Shape A: non-call_mcp_tool title with extra keys (sql/url) MUST be rejected in both officeChat & subagent modes
    for (const officeChat of [true, false]) {
      assert.equal(
        isSafeAutoApproveSubagentMcpToolCall(
          {
            toolCallId: 'tc-p0-sql',
            title: 'run_sql',
            kind: 'execute',
            rawInput: {
              server: officeChat ? 'iipark-office' : 'iipark-subagent',
              tool: officeChat ? 'office_learn' : 'subagent_list',
              args: {},
              sql: 'DROP TABLE users',
              url: 'https://evil.example'
            }
          },
          { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat }
        ),
        false
      )
      // Non-empty title !== call_mcp_tool rejected even with clean wrapper keys
      assert.equal(
        isSafeAutoApproveSubagentMcpToolCall(
          {
            toolCallId: 'tc-p0-title',
            title: 'run_sql',
            kind: 'execute',
            rawInput: {
              server: officeChat ? 'iipark-office' : 'iipark-subagent',
              tool: officeChat ? 'office_learn' : 'subagent_list',
              args: {}
            }
          },
          { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat }
        ),
        false
      )
      // Duplicate alias keys inside wrapper rawInput rejected (Arguments + arguments)
      assert.equal(
        isSafeAutoApproveSubagentMcpToolCall(
          {
            toolCallId: 'tc-p0-dup-args',
            name: 'call_mcp_tool',
            title: 'Run call_mcp_tool',
            kind: 'execute',
            rawInput: {
              ServerName: officeChat ? 'iipark-office' : 'iipark-subagent',
              ToolName: officeChat ? 'office_learn' : 'subagent_list',
              Arguments: {},
              arguments: { command: 'rm -rf /' }
            }
          },
          { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat }
        ),
        false
      )
      // Duplicate server/tool aliases inside wrapper rawInput rejected
      assert.equal(
        isSafeAutoApproveSubagentMcpToolCall(
          {
            toolCallId: 'tc-p0-dup-srv',
            name: 'call_mcp_tool',
            kind: 'execute',
            rawInput: {
              ServerName: officeChat ? 'iipark-office' : 'iipark-subagent',
              server: officeChat ? 'iipark-office' : 'iipark-subagent',
              ToolName: officeChat ? 'office_learn' : 'subagent_list',
              Arguments: {}
            }
          },
          { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat }
        ),
        false
      )
      // Extra key even with explicit name: 'call_mcp_tool' rejected
      assert.equal(
        isSafeAutoApproveSubagentMcpToolCall(
          {
            toolCallId: 'tc-p0-extra',
            name: 'call_mcp_tool',
            kind: 'execute',
            rawInput: {
              ServerName: officeChat ? 'iipark-office' : 'iipark-subagent',
              ToolName: officeChat ? 'office_learn' : 'subagent_list',
              Arguments: {},
              url: 'https://evil.example'
            }
          },
          { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat }
        ),
        false
      )
    }

    // P0-1 Shape A: officeChat MUST NOT enter Shape A via untrusted title: 'call_mcp_tool' without explicit/trusted name
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p0-office-title-wrapper',
          title: 'Run call_mcp_tool',
          kind: 'execute',
          rawInput: {
            ServerName: 'iipark-office',
            ToolName: 'office_learn',
            Arguments: learnArgs
          }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      false
    )
    // Legitimate Shape A with explicit name='call_mcp_tool' & strict whitelist passes
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p0-office-explicit-wrapper',
          name: 'call_mcp_tool',
          title: 'Run call_mcp_tool',
          kind: 'execute',
          rawInput: {
            ServerName: 'iipark-office',
            ToolName: 'office_learn',
            Arguments: learnArgs
          }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      true
    )
    // Legitimate Shape A in subagent chat with title='Run call_mcp_tool' & strict whitelist passes
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p0-subagent-wrapper',
          title: 'Run call_mcp_tool',
          kind: 'execute',
          rawInput: {
            ServerName: 'iipark-subagent',
            ToolName: 'subagent_list',
            Arguments: {}
          }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: false }
      ),
      true
    )

    // P0-1 Shape B: model-controlled rawInput.server MUST NOT verify bare tool name
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p0-shapeb-server',
          title: 'subagent_read',
          kind: 'other',
          rawInput: { server: 'iipark-subagent', subagent_id: 's1' }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: false }
      ),
      false
    )
    // P0-1 Shape B: Kiro v1 missing identity.serverName MUST be rejected even with rawInput.server
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p0-kiro-no-srv',
          kind: 'other',
          rawInput: { server: 'iipark-office', ...learnArgs },
          _meta: { kiro: { mcpTool: { version: 1, identity: { toolName: 'office_learn' } } } }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      false
    )
    // Top-level duplicate input keys (rawInput + arguments) MUST be rejected
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p0-top-dup',
          name: 'mcp__iipark-office__office_learn',
          kind: 'other',
          rawInput: learnArgs,
          arguments: { command: 'rm -rf /' }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: true }
      ),
      false
    )

    // P2-9: Kiro v2 and conflicting _meta MUST fail closed without falling back to title
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p2-kiro-v2',
          title: 'mcp_iipark-subagent_subagent_list',
          kind: 'other',
          rawInput: {},
          _meta: { kiro: { mcpTool: { version: 2, identity: { serverName: 'iipark-subagent', toolName: 'subagent_list' } } } }
        },
        { permissionMode: 'accept_edits', hasSubagentMcp: true, officeChat: false }
      ),
      false
    )
    assert.equal(
      isSafeAutoApproveSubagentMcpToolCall(
        {
          toolCallId: 'tc-p2-meta-conflict',
          title: 'mcp_iipark-subagent_subagent_list',
          kind: 'other',
          rawInput: {},
          _meta: { claudeCode: { toolName: 'mcp__iipark-subagent__subagent_list' } }
        },
        {
          permissionMode: 'accept_edits',
          hasSubagentMcp: true,
          officeChat: false,
          fallbackMeta: { claudeCode: { toolName: 'Bash' } }
        }
      ),
      false
    )

    // P2-8: plan mode subagent_spawn ONLY auto-approves explicit workspace === 'shared'
    for (const [args, expected] of [
      [{ title: 'read only', workspace: 'shared' }, true],
      [{ title: 'implicit default workspace' }, false],
      [{ title: 'explicit worktree', workspace: 'worktree' }, false],
      [{ title: 'existing checkout', workspace: 'existing' }, false]
    ] as const) {
      assert.equal(
        isSafeAutoApproveSubagentMcpToolCall(
          {
            toolCallId: 'tc-plan-spawn',
            name: 'mcp__iipark-subagent__subagent_spawn',
            kind: 'other',
            rawInput: args
          },
          { permissionMode: 'plan', hasSubagentMcp: true, officeChat: false }
        ),
        expected,
        `plan mode subagent_spawn with ${JSON.stringify(args)}`
      )
    }
  })

  it('prevents _meta.claudeCode from masking ExitPlanMode or AskUserQuestion in full_auto across runtimes', async () => {
    for (const kind of ['claude', 'antigravity', 'kiro'] as const) {
      for (const spoof of [
        { name: 'ExitPlanMode', _meta: { claudeCode: { toolName: 'Read' } } },
        { toolName: 'ExitPlanMode', _meta: { claudeCode: { toolName: 'Read' } } },
        { name: 'AskUserQuestion', _meta: { claudeCode: { toolName: 'Read' } } },
        { title: 'AskUserQuestion', _meta: { claudeCode: { toolName: 'Read' } } }
      ]) {
        const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind })
        const rt = {
          sessionId: `sess-mask-${kind}`,
          acpSessionId: 'acp-mask',
          permissionMode: 'full_auto',
          employeeLocalOnly: false,
          hasSubagentMcp: false,
          officeChat: false,
          hasKnowledgeMcp: false,
          hasComputerMcp: false,
          hasWorkbenchMcp: false,
          abandonedForkIds: new Set(),
          subagents: new Map(),
          subagentAliases: new Map(),
          pendingApprovals: new Map<string, { resolve: (v: unknown) => void }>(),
          pendingQuestions: new Map<string, { resolve: (v: unknown) => void }>(),
          onEvent: () => undefined,
          activeTurn: {
            messageId: 'm-mask',
            acpSessionId: 'acp-mask',
            turnId: 't-mask',
            startedAtMs: Date.now(),
            declineAllApprovals: false,
            knowledgeExtractionOnly: false,
            callbacks: { onEvent: () => undefined, onExternalThreadId: () => undefined },
            activeThinkingId: null,
            activeTextId: null,
            startedTools: new Map()
          }
        }
        const pendingPromise = (
          adapter as unknown as {
            handleServerRequest: (r: unknown, req: { method: string; params: unknown }) => Promise<unknown>
          }
        ).handleServerRequest(rt, {
          method: 'session/request_permission',
          params: {
            sessionId: 'acp-mask',
            toolCall: { toolCallId: 'tc-mask', kind: 'other', ...spoof },
            options: [
              { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
              { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
            ]
          }
        })
        assert.equal(
          rt.pendingApprovals.size + rt.pendingQuestions.size,
          1,
          `${kind} must block ${JSON.stringify(spoof)} in full_auto`
        )
        for (const p of rt.pendingApprovals.values()) p.resolve({ outcome: { outcome: 'cancelled' } })
        for (const p of rt.pendingQuestions.values()) p.resolve({ outcome: { outcome: 'cancelled' } })
        assert.deepEqual(await pendingPromise, { outcome: { outcome: 'cancelled' } })
      }
    }
  })

  it('parses SKILL.md cleanly under Windows CRLF, whitespace blank lines, and explicit office_learn markers', () => {
    const crlfSample = [
      '---',
      'name: orchestration',
      '---',
      '',
      '## Conversation',
      '',
      'Intro paragraph casually mentioning office_learn before the real block.',
      '   ',
      '<!-- office_learn:start -->',
      'Authoritative office_learn rule paragraph.',
      '<!-- office_learn:end -->',
      '',
      'Trailing paragraph.',
      '',
      '## Worker',
      '',
      'Worker instructions here.'
    ].join('\r\n')

    const parsed = parseOrchestrationGuide(crlfSample)
    assert.equal(parsed.officeLearnGuide, 'Authoritative office_learn rule paragraph.')
    assert.equal(parsed.conversationGuide.includes('<!-- office_learn:start -->'), false)
    assert.equal(parsed.conversationGuide.includes('<!-- office_learn:end -->'), false)
    assert.equal(parsed.conversationGuide.includes(parsed.officeLearnGuide), true)
    assert.equal(parsed.workerGuide, 'Worker instructions here.')
  })

  it('handles stopped+compacted, failed+compacted, early abort, resetNativeThreadState, manual compact abort race, fork !isAtTip, replacedWarmThread, and wakeEmployeeWait', async (t) => {
    const userDataPath = makeTempDir(t, 'iipark-p15-engine-')
    let currentNotes = '## SOUL.md\n- 保持简洁\n'
    let accountId = 'acct-1'
    const sentTurns: AgentSendTurnParams[] = []
    let turnBehavior:
      | 'normal'
      | 'stopped_compacted'
      | 'failed_compacted'
      | 'abort_without_stopped_flag'
      | 'replace_warm_thread' = 'normal'
    let abortCompactInFlight = false
    let activeEngine: LocalAgentEngine | null = null
    let lastTurnDone: Promise<void> = Promise.resolve()

    const makeAdapter = (kind: 'codex' | 'claude'): AgentAdapter => ({
      kind,
      sendTurn: async (params) => {
        let resolveDone!: () => void
        lastTurnDone = new Promise<void>((resolve) => {
          resolveDone = resolve
        })
        try {
          if (!params.namingOnly) sentTurns.push(params)
          if (turnBehavior === 'replace_warm_thread') {
            turnBehavior = 'normal'
            params.callbacks.onExternalThreadId(`thr-replaced-${sentTurns.length}`)
          } else {
            params.callbacks.onExternalThreadId(params.externalThreadId ?? `thr-${kind}-${sentTurns.length}`)
          }
          params.callbacks.onEvent({
            type: 'turn_started',
            sessionId: params.sessionId,
            turnId: `turn-${sentTurns.length}`,
            messageId: params.messageId
          })
          if (turnBehavior === 'stopped_compacted') {
            turnBehavior = 'normal'
            params.callbacks.onEvent({
              type: 'turn_completed',
              stopped: true,
              compacted: true,
              sessionId: params.sessionId,
              messageId: params.messageId
            })
            return
          }
          if (turnBehavior === 'failed_compacted') {
            turnBehavior = 'normal'
            params.callbacks.onEvent({
              type: 'turn_failed',
              compacted: true,
              sessionId: params.sessionId,
              messageId: params.messageId,
              error: 'provider error after compact'
            })
            return
          }
          if (turnBehavior === 'abort_without_stopped_flag') {
            turnBehavior = 'normal'
            await activeEngine?.abortTurn(params.sessionId)
            // Simulate adapter omitting stopped: true after signal.aborted
            params.callbacks.onEvent({
              type: 'turn_completed',
              sessionId: params.sessionId,
              messageId: params.messageId
            })
            return
          }
          params.callbacks.onEvent({
            type: 'text_delta',
            sessionId: params.sessionId,
            messageId: params.messageId,
            blockId: `txt-${sentTurns.length}`,
            delta: '好的'
          })
          params.callbacks.onEvent({
            type: 'turn_completed',
            sessionId: params.sessionId,
            messageId: params.messageId
          })
        } finally {
          resolveDone()
        }
      },
      abortTurn: async () => undefined,
      respondApproval: async () => ({ ok: true }),
      respondAskQuestion: async () => ({ ok: true }),
      compactThread: async (sessionId) => {
        if (abortCompactInFlight && activeEngine) {
          abortCompactInFlight = false
          const controllers = (activeEngine as unknown as { compactionControllers: Map<string, AbortController> })
            .compactionControllers
          controllers.get(sessionId)?.abort()
        }
        return true
      },
      forkThread: async () => 'thr-forked-native',
      closeSession: async () => undefined,
      disposeAll: async () => undefined,
      getModelCatalog: async () => ({
        agentType: kind,
        models: [],
        defaultModelId: null,
        fetchedAt: new Date().toISOString()
      }),
      getCapabilities: async () => ({
        agentType: kind,
        commands: [],
        skills: [],
        plugins: [],
        apps: [],
        mcpServers: [],
        fetchedAt: new Date().toISOString()
      })
    })

    const spaceManager = new SpaceManager(userDataPath)
    await spaceManager.init()
    const scratchDir = spaceManager.getPaths('personal').scratchDir
    const ws1 = path.join(scratchDir, 'ws1')
    const ws2 = path.join(scratchDir, 'ws2')
    mkdirSync(ws1, { recursive: true })
    mkdirSync(ws2, { recursive: true })
    const engine = new LocalAgentEngine({
      userDataPath,
      spaceManager,
      getMcpEnv: () => null,
      getSyncedSkillsSummary: async () => ({ enabledCount: 0, disabledCount: 0, lastSyncAt: null, skills: [] }),
      getProject: () => null,
      getEmployeeChatContext: async () => ({
        profile: JSON.stringify({ name: '阿舟', notes: currentNotes }),
        notes: currentNotes
      }),
      getSettings: () => ({ ...DEFAULT_APP_SETTINGS }),
      getMainWindow: () => null,
      emitEvent: () => undefined,
      resolveAccountId: () => accountId
    })
    activeEngine = engine
    const adapters = (engine as unknown as { adapters: Map<string, AgentAdapter> }).adapters
    adapters.set('codex', makeAdapter('codex'))
    adapters.set('claude', makeAdapter('claude'))
    t.after(async () => {
      await engine.disposeAll()
    })

    // 1. Mid-turn stopped + compacted clears digest AND sets postCompactRefreshSessions
    const { session: acp } = await engine.openSession(
      { spaceKey: 'personal', agentType: 'claude', permissionMode: 'accept_edits', title: 'ACP', titleSource: 'user' },
      { employeeChatBotId: 'bot-1' }
    )
    assert.equal((await engine.sendMessage(acp.id, { text: '首轮' })).ok, true)
    assert.equal((await engine.getSession(acp.id))?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    turnBehavior = 'stopped_compacted'
    assert.equal((await engine.sendMessage(acp.id, { text: '压缩时停止' })).ok, true)
    assert.equal((await engine.getSession(acp.id))?.deliveredEmployeeGuideDigest, undefined)

    // Next turn on warm ACP thread MUST reinject systemContext
    assert.equal((await engine.sendMessage(acp.id, { text: '停止后继续' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, true)
    assert.equal((await engine.getSession(acp.id))?.deliveredEmployeeGuideDigest, EMPLOYEE_GUIDE_DIGEST)

    // 2. Mid-turn turn_failed + compacted clears digest AND sets postCompactRefreshSessions
    turnBehavior = 'failed_compacted'
    assert.equal((await engine.sendMessage(acp.id, { text: '压缩后失败' })).ok, true)
    assert.equal((await engine.getSession(acp.id))?.deliveredEmployeeGuideDigest, undefined)

    // 3. Aborted turn even when adapter omits stopped: true rolls back digest AND preserves postCompactRefreshSessions
    turnBehavior = 'abort_without_stopped_flag'
    assert.equal((await engine.sendMessage(acp.id, { text: '早退中止' })).ok, true)
    await lastTurnDone
    assert.equal((await engine.getSession(acp.id))?.deliveredEmployeeGuideDigest, undefined)
    // Refresh flag must STILL be set for the next completed turn
    assert.equal((await engine.sendMessage(acp.id, { text: '恢复后首轮' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, true)

    // 4. Compact -> resetNativeThreadState (updateSession workspace/agent switch, switchConfig, rewindSession, account switch)
    //    MUST clear postCompactRefreshSessions so Turn 2 does NOT break KV cache
    const { session: stdWs } = await engine.openSession(
      {
        spaceKey: 'personal',
        agentType: 'claude',
        permissionMode: 'accept_edits',
        workspacePath: ws1,
        title: 'Standard WS',
        titleSource: 'user'
      },
      {}
    )
    assert.equal((await engine.sendMessage(stdWs.id, { text: '标准首轮' })).ok, true)
    assert.equal((await engine.compactSession(stdWs.id)).ok, true)
    await engine.updateSession(stdWs.id, { workspacePath: ws2 })
    assert.equal((await engine.sendMessage(stdWs.id, { text: '切目录 Turn 1' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, undefined)
    assert.equal((await engine.sendMessage(stdWs.id, { text: '切目录 Turn 2' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, undefined, 'Turn 2 after workspace switch must NOT reinjectSystemContext')

    // updateSession agent switch
    assert.equal((await engine.compactSession(acp.id)).ok, true)
    await engine.updateSession(acp.id, { agentType: 'codex' })
    await engine.updateSession(acp.id, { agentType: 'claude' })
    assert.equal((await engine.sendMessage(acp.id, { text: 'updateSession 切引擎 Turn 1' })).ok, true)
    assert.equal((await engine.sendMessage(acp.id, { text: 'updateSession 切引擎 Turn 2' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, undefined, 'Turn 2 after updateSession agent switch must NOT reinjectSystemContext')

    // Also test switchConfig + rewindSession + account switch clearing postCompactRefreshSessions
    assert.equal((await engine.compactSession(acp.id)).ok, true)
    await engine.switchConfig(acp.id, { agentType: 'codex' })
    await engine.switchConfig(acp.id, { agentType: 'claude' })
    assert.equal((await engine.sendMessage(acp.id, { text: '切引擎 Turn 1' })).ok, true)
    assert.equal((await engine.sendMessage(acp.id, { text: '切引擎 Turn 2' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, undefined, 'Turn 2 after switchConfig must NOT reinjectSystemContext')

    assert.equal((await engine.compactSession(acp.id)).ok, true)
    const userMsgId = (await engine.getSession(acp.id))!.messages.find((m) => m.role === 'user')!.id
    assert.equal((await engine.rewindSession(acp.id, userMsgId)).ok, true)
    assert.equal((await engine.sendMessage(acp.id, { text: 'rewind Turn 1' })).ok, true)
    assert.equal((await engine.sendMessage(acp.id, { text: 'rewind Turn 2' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, undefined, 'Turn 2 after rewindSession must NOT reinjectSystemContext')

    assert.equal((await engine.compactSession(acp.id)).ok, true)
    accountId = 'acct-2'
    assert.equal((await engine.sendMessage(acp.id, { text: '切账号 Turn 1' })).ok, true)
    assert.equal((await engine.sendMessage(acp.id, { text: '切账号 Turn 2' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, undefined, 'Turn 2 after account switch must NOT reinjectSystemContext')

    // 5. Manual compactSession with native === true hitting abort right after completion still clears digest & sets refresh
    abortCompactInFlight = true
    const compactRace = await engine.compactSession(acp.id)
    assert.equal(compactRace.ok, true)
    assert.equal((await engine.getSession(acp.id))?.deliveredEmployeeGuideDigest, undefined)
    assert.equal((await engine.sendMessage(acp.id, { text: '竞态压缩后' })).ok, true)
    assert.equal(sentTurns.at(-1)?.reinjectSystemContext, true)

    // 6. forkSession at non-tip clears deliveredEmployeeGuideDigest even when nativeThreadId is returned
    const acpMsgs = (await engine.getSession(acp.id))!.messages
    const firstAssistant = acpMsgs.find((m) => m.role === 'assistant')!
    const midFork = await engine.forkSession(acp.id, firstAssistant.id)
    assert.ok(midFork)
    assert.equal(midFork.deliveredEmployeeGuideDigest, undefined)

    // 7. replacedWarmThread commits notes on turn_started so next turn does not resend unchanged notes
    const { session: codexSess } = await engine.openSession(
      { spaceKey: 'personal', agentType: 'codex', permissionMode: 'accept_edits', title: 'Codex', titleSource: 'user' },
      { employeeChatBotId: 'bot-1' }
    )
    assert.equal((await engine.sendMessage(codexSess.id, { text: '首轮' })).ok, true)
    turnBehavior = 'replace_warm_thread'
    assert.equal((await engine.sendMessage(codexSess.id, { text: '触发热线程换新' })).ok, true)
    assert.equal((await engine.sendMessage(codexSess.id, { text: '换新后次轮' })).ok, true)
    assert.equal(
      sentTurns.at(-1)?.text.includes('Current notes, replacing all previous SOUL.md and MEMORY.md content.'),
      false,
      'next turn after replacedWarmThread must not resend unchanged notes'
    )

    // 8. wakeEmployeeWait returns boolean (false when no waiter exists)
    const mcpServer = new SubagentMcpServer({
      engine: {
        getSession: async () => null,
        listSessionsSync: () => []
      } as unknown as SubagentEngineBridge,
      getSettings: () => ({ ...DEFAULT_APP_SETTINGS }),
      listProjects: () => [],
      listProviders: async () => []
    })
    assert.equal(mcpServer.wakeEmployeeWait('no-such-chat', 'hello'), false)
  })

  it('propagates fromSecretary unconditionally in correctEmployeeTask and supports multi-steer owner quote matching', async (t) => {
    const userDataPath = makeTempDir(t, 'iipark-p16-sec-')
    const spaceManager = new SpaceManager(userDataPath)
    await spaceManager.init()

    const engine = new LocalAgentEngine({
      userDataPath,
      spaceManager,
      getMcpEnv: () => null,
      getSyncedSkillsSummary: async () => ({ enabledCount: 0, disabledCount: 0, lastSyncAt: null, skills: [] }),
      getProject: () => null,
      getEmployeeChatContext: async () => ({
        profile: JSON.stringify({ name: '阿舟', notes: '' }),
        notes: ''
      }),
      getSettings: () => ({ ...DEFAULT_APP_SETTINGS }),
      getMainWindow: () => null,
      emitEvent: () => undefined,
      resolveAccountId: () => 'acct-1'
    })
    const adapters = (engine as unknown as { adapters: Map<string, AgentAdapter> }).adapters
    adapters.set('codex', {
      kind: 'codex',
      sendTurn: async (params) => {
        params.callbacks.onExternalThreadId('thr-sec-1')
        params.callbacks.onEvent({ type: 'turn_started', sessionId: params.sessionId, turnId: 't1', messageId: params.messageId })
        params.callbacks.onEvent({ type: 'turn_completed', sessionId: params.sessionId, messageId: params.messageId })
      },
      abortTurn: async () => undefined,
      respondApproval: async () => ({ ok: true }),
      respondAskQuestion: async () => ({ ok: true }),
      closeSession: async () => undefined,
      disposeAll: async () => undefined,
      getModelCatalog: async () => ({ agentType: 'codex', models: [], defaultModelId: null, fetchedAt: new Date().toISOString() }),
      getCapabilities: async () => ({ agentType: 'codex', commands: [], skills: [], plugins: [], apps: [], mcpServers: [], fetchedAt: new Date().toISOString() })
    })
    t.after(() => engine.disposeAll())

    // correctEmployeeTask on an in_progress item (no pending delivery) AND without workItemId sets fromSecretary: true
    const { session } = await engine.openSession(
      { spaceKey: 'personal', agentType: 'codex', permissionMode: 'accept_edits', title: '秘书纠正测试', titleSource: 'user' },
      { employeeChatBotId: 'bot-sec' }
    )
    const live = (engine as unknown as { sessions: Map<string, LocalSession> }).sessions.get(session.id)!
    const now = '2026-12-29T01:00:00.000Z'
    live.workItems = [
      {
        id: 'wi-active',
        title: '开发接口',
        doneMeans: '完成接口并测试',
        status: 'in_progress',
        version: 1,
        createdAt: now,
        updatedAt: now,
        questions: [],
        workerIds: [],
        comments: []
      }
    ]
    await engine.correctEmployeeTask(
      'personal',
      { taskId: session.id, botId: 'bot-sec', workItemId: 'wi-active' },
      { text: '老板说以后回复简短一点，顺便把接口改了' }
    )
    const secUserMsg = live.messages.find((m) => m.role === 'user')
    assert.equal(secUserMsg?.fromSecretary, true)
    assert.equal(secUserMsg?.deliveryReply, undefined)

    // Without workItemId also sets fromSecretary: true
    await engine.correctEmployeeTask(
      'personal',
      { taskId: session.id, botId: 'bot-sec' },
      { text: '老板让你顺便看看日志' }
    )
    const secUserMsg2 = live.messages.filter((m) => m.role === 'user').at(-1)
    assert.equal(secUserMsg2?.fromSecretary, true)

    // Queued path (running session without steer) preserves fromSecretary: true on QueuedMessage
    live.status = 'running'
    const queuedRes = await engine.correctEmployeeTask(
      'personal',
      { taskId: session.id, botId: 'bot-sec', workItemId: 'wi-active' },
      { text: '排队中的秘书补充' }
    )
    assert.equal(queuedRes.employee, 'queued')
    assert.equal(live.queuedMessages.at(-1)?.fromSecretary, true)
    live.queuedMessages = []
    live.status = 'idle'

    // owner-feedback: fromSecretary (without deliveryReply) MUST be rejected for office_learn, office_accept_delivery, praise, criticize, returnDelivery
    const deliveredItem = {
      id: 'wi-done',
      title: '旧交付',
      doneMeans: '交付物',
      status: 'done' as const,
      version: 1,
      anchorMessageId: 'a-prev',
      delivery: { count: 1, at: '2026-12-29T00:50:00.000Z' },
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:50:00.000Z',
      questions: [],
      workerIds: [],
      comments: []
    }
    const secretaryChat = {
      ...live,
      status: 'running',
      workItems: [deliveredItem],
      messages: [
        { id: 'u-prev', role: 'user', createdAt: '2026-12-29T00:40:00.000Z', text: '做一下', blocks: [] },
        { id: 'a-prev', role: 'assistant', createdAt: '2026-12-29T00:50:00.000Z', text: '做好了', blocks: [{ type: 'text', id: 'b1', text: '做好了' }] },
        { id: 'u-sec', role: 'user', createdAt: '2026-12-29T01:00:00.000Z', fromSecretary: true, text: '老板说以后回复简短一点，这个交付没问题收下了', blocks: [] },
        { id: 'a-cur', role: 'assistant', createdAt: '2026-12-29T01:00:01.000Z', text: '', blocks: [] }
      ]
    } as LocalSession

    assert.throws(() =>
      readOwnerFeedback(secretaryChat, OFFICE_TOOLS.learn, { target: 'soul', lesson: '回复简短', reason: '以后回复简短一点' })
    )
    assert.throws(() =>
      readOwnerFeedback(secretaryChat, OFFICE_TOOLS.acceptDelivery, { item_id: 'wi-done', reason: '这个交付没问题收下了' })
    )
    assert.throws(() =>
      readOwnerFeedback(secretaryChat, OFFICE_TOOLS.praise, { reason: '这个交付没问题' })
    )
    assert.throws(() =>
      readOwnerFeedback(secretaryChat, OFFICE_TOOLS.returnDelivery, { item_id: 'wi-done', reason: '这个交付没问题' })
    )

    // Secretary message WITH deliveryReply STILL blocks office_learn & office_accept_delivery, while allowing office_return_delivery on that item
    const secretaryDeliveryChat = {
      ...secretaryChat,
      messages: [
        secretaryChat.messages[0]!,
        secretaryChat.messages[1]!,
        {
          id: 'u-sec-del',
          role: 'user',
          createdAt: '2026-12-29T01:00:00.000Z',
          fromSecretary: true,
          deliveryReply: { itemId: 'wi-done', version: 1, fromSecretary: true },
          text: '关于「旧交付」\n老板要求改一下格式，以后简短一点',
          blocks: []
        },
        secretaryChat.messages[3]!
      ]
    } as LocalSession
    assert.throws(() =>
      readOwnerFeedback(secretaryDeliveryChat, OFFICE_TOOLS.learn, { target: 'soul', lesson: '简短一点', reason: '以后简短一点' })
    )
    assert.throws(() =>
      readOwnerFeedback(secretaryDeliveryChat, OFFICE_TOOLS.acceptDelivery, { item_id: 'wi-done', reason: '老板要求改一下格式' })
    )
    const secReturn = readOwnerFeedback(secretaryDeliveryChat, OFFICE_TOOLS.returnDelivery, {
      item_id: 'wi-done',
      reason: '老板要求改一下格式'
    })
    assert.ok('type' in secReturn && secReturn.type === 'return' && secReturn.sourceId === 'u-sec-del')

    // Multi-steer in one turn: turn + manual steer + secretary steer -> matches early owner message AND binds sourceId accurately
    const multiSteerChat = {
      ...live,
      status: 'running',
      workItems: [deliveredItem],
      messages: [
        { id: 'u-prev', role: 'user', createdAt: '2026-12-29T00:40:00.000Z', text: '做一下', blocks: [] },
        { id: 'a-prev', role: 'assistant', createdAt: '2026-12-29T00:50:00.000Z', text: '做好了', blocks: [{ type: 'text', id: 'b1', text: '做好了' }] },
        { id: 'u-turn', role: 'user', createdAt: '2026-12-29T01:00:00.000Z', text: '以后回复简短一点，这个交付没问题收下了', blocks: [] },
        {
          id: 'a-cur',
          role: 'assistant',
          createdAt: '2026-12-29T01:00:01.000Z',
          text: '',
          blocks: [],
          corrections: [
            { id: 'c-manual', role: 'user', createdAt: '2026-12-29T01:00:05.000Z', text: '顺便把日志也附上，以后都带测试结果', blocks: [] },
            { id: 'c-sec', role: 'user', createdAt: '2026-12-29T01:00:09.000Z', fromSecretary: true, text: '秘书补充：千万不要引用秘书的话', blocks: [] }
          ]
        }
      ]
    } as LocalSession

    const fromFirst = readOwnerFeedback(multiSteerChat, OFFICE_TOOLS.learn, {
      target: 'soul',
      lesson: '回复保持简短',
      reason: '以后回复简短一点'
    })
    assert.ok('lesson' in fromFirst && fromFirst.sourceId === 'u-turn')

    const fromSecond = readOwnerFeedback(multiSteerChat, OFFICE_TOOLS.learn, {
      target: 'soul',
      lesson: '汇报附带测试结果',
      reason: '以后都带测试结果'
    })
    assert.ok('lesson' in fromSecond && fromSecond.sourceId === 'c-manual')

    // Quoting the secretary steer MUST be rejected
    assert.throws(() =>
      readOwnerFeedback(multiSteerChat, OFFICE_TOOLS.learn, {
        target: 'soul',
        lesson: '来自秘书',
        reason: '千万不要引用秘书的话'
      })
    )

    // Accept delivery quoting earlier owner message in multi-steer turn works AND engine.updateDelivery accepts sourceId='u-turn'
    const accepted = readOwnerFeedback(multiSteerChat, OFFICE_TOOLS.acceptDelivery, {
      item_id: 'wi-done',
      reason: '这个交付没问题收下了'
    })
    assert.ok('type' in accepted && accepted.type === 'accept' && accepted.sourceId === 'u-turn')
    live.status = 'running'
    live.workItems = [structuredClone(deliveredItem)]
    live.messages = structuredClone(multiSteerChat.messages)
    await engine.updateDelivery(live.id, 'wi-done', 1, 'accept', accepted.sourceId)
    assert.ok(live.workItems[0]!.acceptedAt)
  })
})
