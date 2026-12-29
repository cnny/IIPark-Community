import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import React, { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { IIParkSelect } from '../src/renderer/components/IIParkSelect.js'
import type { ModelPickerProps } from '../src/renderer/components/ModelPicker.js'
import { IIParkProvider, IIParkStore } from '../src/renderer/state/store.js'
import type { AgentModelSelection } from '../src/shared/company.js'
import type { AgentAccountsState, AgentKind, AiProviderStatus } from '../src/shared/types.js'

// Capture the actual options and callbacks before the select opens its DOM portal.
// Keep the picker, its hooks and the store real, with the desktop bridge disconnected.
const probe = 'data:text/javascript,' + encodeURIComponent(`
  export const controls = []
  export function IIParkSelect(props) { controls.push(props); return null }
`)
register('data:text/javascript,' + encodeURIComponent(`
  export function resolve(specifier, context, next) {
    if (specifier === './IIParkSelect.js' && context.parentURL.endsWith('/ModelPicker.tsx'))
      return { url: ${JSON.stringify(probe)}, shortCircuit: true }
    return next(specifier, context)
  }
`), import.meta.url)
const { controls }: { controls: Parameters<typeof IIParkSelect>[0][] } = await import(probe)
const { ModelPicker } = await import('../src/renderer/components/ModelPicker.js')
test.before(() => { Object.assign(globalThis, { React }) })
test.after(() => { Reflect.deleteProperty(globalThis, 'React') })

const saved: AgentModelSelection = { agentType: 'codex', modelId: 'old', reasoningEffort: 'high', serviceTier: 'default' }
function provider(id: AgentKind, enabled = true, authStatus: AiProviderStatus['authStatus'] = 'authenticated') {
  return { id, name: id, installed: true, enabled, authStatus } as AiProviderStatus
}

function accounts(activeAccountId: string | null, updatedAt = 1) {
  const profile = { supported: true, activeAccountId, accounts: [
    { id: 'valid', needsSignIn: false }, { id: 'expired', needsSignIn: true }
  ] }
  return { updatedAt, providers: { codex: profile, claude: profile, antigravity: profile,
    workbuddy: { supported: true, activeAccountId: 'key', accounts: [{ id: 'key', authKind: 'api-key', needsSignIn: false }] }
  } } as unknown as AgentAccountsState
}

function render(store: IIParkStore, props: Partial<ModelPickerProps> = {}) {
  controls.length = 0
  const children = h(ModelPicker, { value: saved, onChange: () => assert.fail('unexpected save'), ...props })
  renderToStaticMarkup(h(IIParkProvider, { store, connect: false, children }))
  return controls.slice()
}
const values = (control: typeof controls[number]) => control.options.map(option => option.value)

test('only enabled, signed-in engines are listed, including when the saved choice is invalid', () => {
  const store = new IIParkStore()
  for (const enabled of [true, false]) for (const signedIn of [true, false]) {
    store.providers = [provider('codex', enabled), provider('acp-local')]
    store.accounts = accounts(signedIn ? 'valid' : 'expired')
    const [engine, model] = render(store)
    assert.deepEqual(values(engine), enabled && signedIn ? ['codex', 'acp-local'] : ['acp-local'])
    assert.equal(engine.value, 'codex')
    assert.equal(!!model, enabled && signedIn)
    assert.equal(!!engine.placeholder, !enabled || !signedIn)
  }
})

test('account changes, sign-out and provider removal cannot restore a stale option', () => {
  const store = new IIParkStore()
  store.providers = [provider('codex')]
  store.updateAccounts(accounts('valid'))
  assert.deepEqual(values(render(store)[0]), ['codex'])
  for (const [i, id] of ['expired', 'missing', null].entries()) {
    store.updateAccounts(accounts(id, i + 2))
    store.updateAccounts(accounts('valid', 1))
    const [engine] = render(store)
    assert.deepEqual(values(engine), [])
    assert.ok(engine.disabled)
  }
  store.updateAccounts(accounts('valid', 5))
  assert.deepEqual(values(render(store)[0]), ['codex'])
  store.providers = []
  assert.deepEqual(values(render(store)[0]), [])
  assert.equal(render(store, { value: null }).length, 0)
  assert.equal(render(store, { lockAgent: true }).length, 0)
})

test('follow, engine restrictions, key authentication and custom ACP retain their semantics', () => {
  const store = new IIParkStore()
  store.accounts = accounts('valid')
  store.providers = [provider('codex'), provider('claude', true, 'unauthenticated'),
    provider('workbuddy', true, 'unknown'), provider('acp-local'), provider('acp-unknown', true, 'unknown')]
  assert.deepEqual(values(render(store)[0]), ['codex', 'workbuddy', 'acp-local'])
  const follow = { allowInherit: true, availableOnly: true, allowedAgents: ['codex', 'claude'] as const }
  assert.deepEqual(values(render(store, follow)[0]), ['', 'codex'])
  assert.deepEqual(values(render(store, { allowInherit: true, value: null })[0]), ['', 'codex', 'workbuddy', 'acp-local'])
  store.providers = []
  const changes: ModelPickerProps['value'][] = []
  const [engine] = render(store, { ...follow, onChange: next => changes.push(next) })
  assert.deepEqual(values(engine), [''])
  assert.equal(engine.disabled, false)
  engine.onChange('')
  assert.deepEqual(changes, [null])
})

test('an authenticated catalog cannot override sign-out, or a failed account or model refresh', () => {
  const store = new IIParkStore()
  store.providers = [provider('codex', true, 'unknown')]
  store.accounts = accounts('valid')
  store.catalog.codex = { agentType: 'codex', defaultModelId: 'a', fetchedAt: '2026-01-01',
    authStatus: 'authenticated', models: [{ id: 'a', displayName: 'A', efforts: [] }] }
  const [engine, model] = render(store, { availableOnly: true })
  assert.deepEqual(values(engine), ['codex'])
  assert.deepEqual(values(model), ['', 'a'])
  assert.equal(model.value, saved.modelId)
  assert.ok(model.placeholder)
  store.updateAccounts(accounts('expired', 2))
  assert.deepEqual(values(render(store)[0]), [])
  const failed = accounts('valid', 3)
  failed.providers.codex.loadError = 'offline'
  store.updateAccounts(failed)
  assert.deepEqual(values(render(store)[0]), [])
  store.updateAccounts(accounts('valid', 4))
  store.catalog.codex.refreshError = 'offline'
  assert.deepEqual(values(render(store)[0]), [])
})

test('invalid bindings can switch to an eligible engine and change model and effort without automatic saves', () => {
  const store = new IIParkStore()
  store.providers = [provider('codex', false), provider('antigravity')]
  store.accounts = accounts('valid')
  store.catalog = { antigravity: { agentType: 'antigravity', defaultModelId: 'a', fetchedAt: '2026-01-01',
    models: [{ id: 'a', displayName: 'A', efforts: ['low'] }, { id: 'b', displayName: 'B', efforts: ['high'] }] } }
  const changes: ModelPickerProps['value'][] = []
  const onChange: ModelPickerProps['onChange'] = next => changes.push(next)
  const [engine] = render(store, { onChange })
  assert.deepEqual(values(engine), ['antigravity'])
  engine.onChange('codex')
  assert.deepEqual(changes, [])
  engine.onChange('antigravity')
  const next = { agentType: 'antigravity', modelId: 'a', reasoningEffort: null, serviceTier: 'default' }
  assert.deepEqual(changes, [next])
  const [model] = render(store, { onChange, value: changes[0], lockAgent: true })
  assert.deepEqual(values(model), ['', 'a', 'b'])
  model.onChange('b')
  const [, , effort] = render(store, { onChange, value: changes[1] })
  assert.deepEqual(values(effort), ['', 'high'])
  effort.onChange('high')
  assert.deepEqual(changes[2], { ...next, modelId: 'b', reasoningEffort: 'high' })
})
