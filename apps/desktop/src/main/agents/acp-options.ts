import { agentExecutable, childEnvironment, isLocalAccount } from './agent-environment.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { agentName, isCustomAgentKind } from '@iipark/protocol'
import { defaultModelEffort, EFFORT_ORDER, type ExternalAgent } from '../../shared/agents.js'
import type { AgentModelCatalog, CustomAcpAgent, AgentPermissionMode, ReasoningEffort } from '../../shared/types.js'
import type { AcpAgentConnection } from './orca-acp/acp-agent-connection.js'
import { uiException } from '../ui-error.js'

interface Choice {
  value: string
  name: string
  description?: string
}

interface ConfigOption {
  id: string
  category?: string
  currentValue: string
  options?: (Choice | { group: string; name?: string; options: Choice[] })[]
}

/** ACP v1 agents may expose configOptions, the original models/modes fields, or both. */
export interface AcpSessionOptions {
  configOptions?: ConfigOption[]
  models?: {
    currentModelId: string
    availableModels: { modelId: string; name: string; description?: string }[]
  }
  modes?: { currentModeId: string; availableModes: { id: string }[] }
}

function option(session: AcpSessionOptions, category: string) {
  return session.configOptions?.find(item => (item.category ?? item.id) === category ||
    (category === 'model' && item.id === 'model'))
}

function choices(config?: ConfigOption): Choice[] {
  return config?.options?.flatMap(item => 'options' in item
    ? item.options.map(choice => ({ ...choice, groupName: item.name ?? item.group }))
    : [item]) ?? []
}

// Some ACP agents expose the on/off switch and the levels as separate controls.
// Keep the native option id and wire value so "off" is never sent as "none".
function thoughtOptions(session: AcpSessionOptions) {
  return (session.configOptions ?? [])
    .filter(config => (config.category ?? config.id) === 'thought_level')
    .flatMap(config => choices(config).map(({ value }) => ({
      config, value, effort: value === 'off' ? 'none' : value
    })))
}

function modelEffort(session: AcpSessionOptions) {
  const options = thoughtOptions(session)
  const efforts = EFFORT_ORDER.filter(effort => options.some(item => item.effort === effort))
  return {
    efforts,
    supportsDefaultEffort: options.some(item => item.value === 'default'),
    defaultEffort: defaultModelEffort({ efforts })
  }
}

// Ported from Orca acp/options/acp-select-choices, with IIPark's session types.
type GroupedSelectChoice = Choice & { groupName?: string }
type ListedModelChoice = { id: string; label: string; description?: string }

function uniqueListedModels(rows: readonly ListedModelChoice[]): ListedModelChoice[] {
  const byId = new Map<string, ListedModelChoice>()
  for (const row of rows) {
    const existing = byId.get(row.id)
    if (!existing || (!existing.description && row.description)) {
      byId.set(row.id, row)
    }
  }
  return [...byId.values()]
}

function disambiguateGroupedModelLabels(
  choices: readonly GroupedSelectChoice[]
): ListedModelChoice[] {
  const nameCounts = new Map<string, number>()
  for (const choice of choices) {
    nameCounts.set(choice.name, (nameCounts.get(choice.name) ?? 0) + 1)
  }
  return choices.map((choice) => ({
    id: choice.value,
    label:
      choice.groupName && (nameCounts.get(choice.name) ?? 0) > 1
        ? `${choice.name} (${choice.groupName})`
        : choice.name,
    ...(choice.description ? { description: choice.description } : {})
  }))
}

/** The model select's choices, or the legacy model list when the agent offers no select. */
function acpListedModels(
  modelOption: ConfigOption | undefined,
  models: AcpSessionOptions['models']
): ListedModelChoice[] {
  return uniqueListedModels(
    modelOption
      ? disambiguateGroupedModelLabels(choices(modelOption))
      : (models?.availableModels.map((model) => ({
          id: model.modelId,
          label: model.name,
          ...(model.description ? { description: model.description } : {})
        })) ?? [])
  )
}

const runCli = promisify(execFile)

// OpenCode 2 offers free models on a clean install. Only expose models from
// connected providers, even when the advertised default is a free model.
export async function checkAcpAccess(
  catalog: AgentModelCatalog,
  command: string,
  _cwd: string,
  env: NodeJS.ProcessEnv,
  auth: { state: string } | null,
  custom?: CustomAcpAgent
): Promise<void> {
  const kind = catalog.agentType
  const isolated = childEnvironment(env, kind)
  const check = (args: string[]) => {
    return runCli(agentExecutable(command, isolated), args, {
      cwd: isolated.TMPDIR, env: isolated, timeout: 10_000, windowsHide: true
    })
  }
  if (kind === 'opencode') {
    const { stdout } = await check(['auth', 'list', '--format', 'json', '--standalone'])
    const rows: { id: string; connections: { type?: string }[] }[] = JSON.parse(stdout)
    const local = isLocalAccount(isolated)
    const connected = new Set(rows.filter(row => row.connections?.some(c => c && (c.type !== 'env' || local))).map(row => row.id))
    catalog.models = catalog.models.filter(model => connected.has(model.id.split('/')[0]))
    if (!catalog.models.some(model => model.id === catalog.defaultModelId)) {
      catalog.defaultModelId = catalog.models[0]?.id ?? null
      if (catalog.models[0]) catalog.models[0].isDefault = true
    }
    if (!connected.size) catalog.authStatus = 'unauthenticated'
    else if (catalog.models.length) catalog.authStatus = 'authenticated'
  } else if (isCustomAgentKind(kind)) {
    // The configured check must exit successfully only for a signed-in account.
    // Never run a shell or parse localized terminal messages.
    if (!auth && custom?.authCheckArgs?.length) {
      try {
        await check(custom.authCheckArgs)
        catalog.authStatus = 'authenticated'
      } catch (error) {
        if (typeof (error as { code?: unknown }).code !== 'number') throw error
        catalog.authStatus = 'unauthenticated'
      }
    }
  } else if (!auth && kind !== 'claude' && kind !== 'workbuddy' && kind !== 'kiro') {
    // WorkBuddy and Kiro can create offline sessions with an unverified
    // key. Leave those accounts at "key configured" without auth/status.
    catalog.authStatus = 'authenticated'
  }
  if (auth?.state === 'authenticated' && kind !== 'opencode') catalog.authStatus = auth.state
}

// Cursor retains sessions created by session/new. Its authenticated discovery
// method lists each model's parameters without creating a chat.
export async function cursorModelCatalog(client: AcpAgentConnection): Promise<AgentModelCatalog> {
  const { models } = await client.request<{
    models: Array<Choice & { configOptions?: ConfigOption[] }>
  }>('cursor/list_available_models', {}, 20_000)
  return {
    agentType: 'cursor',
    authStatus: 'authenticated',
    defaultModelId: null,
    fetchedAt: new Date().toISOString(),
    models: models.map(model => ({
      id: model.value,
      displayName: model.name || model.value,
      ...modelEffort(model)
    }))
  }
}

export function acpModelCatalog(kind: ExternalAgent, session: AcpSessionOptions): AgentModelCatalog {
  const config = option(session, 'model')
  const effort = modelEffort(session)
  const defaultModelId = config?.currentValue ?? session.models?.currentModelId ?? null
  const models = acpListedModels(config, session.models)
  return {
    agentType: kind,
    defaultModelId,
    fetchedAt: new Date().toISOString(),
    models: models.map(({ id, label, description }) => ({
      id,
      displayName: label || id,
      description,
      isDefault: id === defaultModelId,
      ...effort
    }))
  }
}

function normalizeAcpModeToken(id: string): string {
  const hashIdx = id.lastIndexOf('#')
  const base = hashIdx >= 0 ? id.slice(hashIdx + 1) : id
  return base.toLowerCase().replace(/[^a-z0-9]/g, '')
}

// Copilot publishes the standard mode IDs as URIs. Do not treat a mode on
// an unrelated URI, or e.g. an agent named "architect", as a read-only grant.
export function isAcpPlanMode(id: string | null): boolean {
  return id === 'plan' || id === 'https://agentclientprotocol.com/protocol/session-modes#plan'
}

const ACP_MODE_PREFERENCES: Record<AgentPermissionMode, string[]> = {
  plan: ['plan', 'architect', 'readonly'],
  ask: ['default', 'ask', 'agent', 'build', 'code', 'normal', 'interactive'],
  accept_edits: ['acceptedits', 'edit', 'autoedit', 'yolo', 'default', 'agent', 'build', 'code'],
  full_auto: ['bypasspermissions', 'bypass', 'fullauto', 'autopilot', 'auto', 'yolo', 'dontask', 'agent', 'build', 'default']
}

export function resolveAcpModeId(
  kind: ExternalAgent | 'antigravity',
  permission: AgentPermissionMode,
  availableModes: string[],
  strictEmployee = false
): string | null {
  if (!availableModes.length) return null
  if (strictEmployee) {
    if (permission === 'plan') return availableModes.find(isAcpPlanMode) ?? null
    const required = kind === 'cursor' ? 'agent' : kind === 'copilot'
      ? 'https://agentclientprotocol.com/protocol/session-modes#agent' : 'default'
    return availableModes.includes(required) ? required : null
  }
  const byToken = new Map<string, string>()
  for (const raw of availableModes) {
    const token = normalizeAcpModeToken(raw)
    if (token && !byToken.has(token)) byToken.set(token, raw)
  }
  const candidates = kind === 'cursor' && permission !== 'plan'
      ? ['agent', 'default']
      : ACP_MODE_PREFERENCES[permission]
  for (const candidate of candidates) {
    const matched = byToken.get(candidate)
    if (matched) return matched
  }
  return null
}

function unsupported(field: string, value: string) {
  return uiException('unconfirmed', field + ' = ' + value)
}

function configWriter(client: AcpAgentConnection, sessionId: string, session: AcpSessionOptions) {
  return async (config: ConfigOption, value: string) => {
    if (config.currentValue === value) return
    const result = await client.request<AcpSessionOptions>('session/set_config_option', {
      sessionId, configId: config.id, value
    }, 10_000)
    session.configOptions = result.configOptions
    if (optionById(session, config.id)?.currentValue !== value) {
      throw uiException('unconfirmed', config.id + ' = ' + value)
    }
  }
}

function optionById(session: AcpSessionOptions, id: string) {
  return session.configOptions?.find(item => item.id === id)
}

export async function applyAcpModel(
  client: AcpAgentConnection,
  sessionId: string,
  session: AcpSessionOptions,
  modelId: string | null,
  effort: ReasoningEffort | null,
  employee?: { concreteModelId?: string }
) {
  const setConfig = configWriter(client, sessionId, session)
  const model = option(session, 'model')
  if (employee?.concreteModelId) {
    // Antigravity advertises model+effort variants as concrete native model IDs.
    await client.request('session/set_model', { sessionId, modelId: employee.concreteModelId }, 10_000)
    if (session.models) session.models.currentModelId = employee.concreteModelId
    return
  }
  if (modelId && model) {
    await setConfig(model, modelId)
  } else if (modelId && session.models?.currentModelId !== modelId) {
    if (employee && !session.models?.availableModels.some(m => m.modelId === modelId)) {
      throw unsupported('model', modelId)
    }
    await client.request('session/set_model', { sessionId, modelId }, 10_000)
    if (session.models) session.models.currentModelId = modelId
  }
  // Setting a model or enabling reasoning can replace the other controls.
  const explicit = effort !== null && effort !== 'none'
  const options = thoughtOptions(session)
  const toggle = options.find(item => item.value === 'on' &&
    options.some(other => other.config === item.config && other.effort === 'none'))
  if (explicit && toggle) await setConfig(toggle.config, toggle.value)
  const target = explicit ? effort : modelEffort(session).defaultEffort
  const selected = thoughtOptions(session).find(item => item.effort === target)
  if (selected) await setConfig(selected.config, selected.value)
  if (explicit && (!selected || (toggle && optionById(session, toggle.config.id)?.currentValue !== 'on'))) {
    throw unsupported('thought_level', effort)
  }
  if (employee && modelId && (option(session, 'model')?.currentValue ?? session.models?.currentModelId) !== modelId) {
    throw unsupported('model', modelId)
  }
}

export async function applyAcpOptions(
  kind: ExternalAgent | 'antigravity',
  client: AcpAgentConnection,
  sessionId: string,
  session: AcpSessionOptions,
  permission: AgentPermissionMode,
  modelId: string | null,
  effort: ReasoningEffort | null,
  employee?: { concreteModelId?: string; skipModel?: boolean },
  options?: { skipModel?: boolean }
): Promise<string | null> {
  const setConfig = configWriter(client, sessionId, session)
  const mode = option(session, 'mode')
  const modes = mode ? choices(mode).map(choice => choice.value) : session.modes?.availableModes.map(m => m.id) ?? []
  const modeId = resolveAcpModeId(kind, permission, modes, Boolean(employee))
  if (employee && !modeId) {
    const required = permission === 'plan' ? 'plan' : kind === 'cursor' || kind === 'copilot' ? 'agent' : 'default'
    const name = agentName(kind)
    throw uiException('modeMissing', name + ' · ' + required)
  }
  if (permission === 'plan' && !modeId) {
    throw uiException('planMissing')
  }
  if (modeId && mode) {
    await setConfig(mode, modeId)
  } else if (modeId && session.modes && session.modes.currentModeId !== modeId) {
    await client.request('session/set_mode', { sessionId, modeId }, 10_000)
    session.modes.currentModeId = modeId
  }

  const skipModel = Boolean(employee?.skipModel || options?.skipModel)
  if (!skipModel) {
    await applyAcpModel(client, sessionId, session, modelId, effort, employee)
    if (employee) {
      // A model or thought-level switch can replace all other config options.
      if (modeId && (option(session, 'mode')?.currentValue ?? session.modes?.currentModeId) !== modeId) {
        throw unsupported('mode', modeId)
      }
    }
  }
  return modeId
}
