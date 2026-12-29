import { t, useLanguage } from '../state/i18n.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import {
  defaultModelEffort,
  effortOptions
} from '../../shared/agents.js'
import type { AgentModelSelection } from '../../shared/company.js'
import type { AgentKind, ModelOption, PermissionMode, ReasoningEffort } from '../../shared/types.js'
import { ChevronDown, Cpu, X, Zap } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { IIParkSelect } from './IIParkSelect.js'
import { engineLabel } from '../campus/pixels.js'
import { useIIParkState } from '../state/store.js'

export const permissionOptions = [
  { value: 'ask', get label() { return t('providers.ask') }, get hint() { return t('providers.askHint') } },
  { value: 'accept_edits', get label() { return t('providers.edits') }, get hint() { return t('providers.editsHint') } },
  { value: 'full_auto', get label() { return t('providers.auto') }, get hint() { return t('providers.autoHint') } }
] as const

export function PermissionPicker({ onChange, detailed, ...props }: {
  'aria-label': string
  value: PermissionMode | ''
  placeholder?: string
  onChange: (mode: PermissionMode) => void
  detailed?: boolean
  disabled?: boolean
  className?: string
}) {
  useLanguage()
  const detailedPermissions = permissionOptions.map(({ value, label, hint }) => ({ value, label: label + ' · ' + hint }))
  return <IIParkSelect {...props} options={detailed ? detailedPermissions : permissionOptions} onChange={value => {
    const option = permissionOptions.find(item => item.value === value)
    if (option) onChange(option.value)
  }} />
}

export const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  get none() { return t('common.off') },
  get minimal() { return t('providers.min') },
  get low() { return t('providers.low') },
  get medium() { return t('providers.medium') },
  get high() { return t('providers.high') },
  get xhigh() { return t('providers.xhigh') },
  get max() { return t('providers.max') },
  get ultra() { return t('providers.ultra') }
}

// Keep automatic effort as null in saved settings. Resolve its label only for display.
export function effortLabel(model?: ModelOption, effort?: ReasoningEffort | null) {
  if (effort) return EFFORT_LABELS[effort]
  const automatic = defaultModelEffort(model)
  return automatic ? t('common.default') + ' · ' + EFFORT_LABELS[automatic] : null
}

export function SessionModelButton({ agent, model, effort, showAgent = true, fast, open, disabled, onClick }: {
  agent: AgentKind
  model: string
  effort: string | null
  showAgent?: boolean
  fast?: boolean
  open: boolean
  disabled?: boolean
  onClick: () => void
}) {
  useLanguage()
  const label = [model, effort].filter(Boolean).join(' · ')
  const engine = engineLabel(agent) + ' · '
  return <button type="button" className="chat-model-trigger" aria-label={t('providers.model')}
    aria-expanded={open} disabled={disabled} title={engine + label} onClick={onClick}>
    <Cpu size={15} /><span>{showAgent && <bdi>{engine}</bdi>}{label}</span>
    {fast && <Zap size={13} className="gold" fill="currentColor" aria-label={t('providers.fast')} />}
    <ChevronDown size={14} />
  </button>
}

export function SessionModelOptions({ setOpen, children }: { setOpen: (open: boolean) => void; children: ReactNode }) {
  useLanguage()
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      // IIParkSelect renders its options in a portal outside the panel.
      if (!(e.target as Element).closest('.chat-model-options, .chat-model-trigger, .iipark-options')) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [setOpen])
  return <div className="chat-model-options">
    <div className="section-head">
      <strong>{t('providers.model')}</strong>
      <button type="button" className="ghost small" aria-label={t('common.close') + ' · ' + t('providers.model')} onClick={() => setOpen(false)}><X size={15} /></button>
    </div>
    {children}
  </div>
}

export interface ModelPickerProps {
  value: AgentModelSelection | null
  fallback?: AgentModelSelection
  allowInherit?: boolean
  inheritLabel?: string
  availableOnly?: boolean
  allowedAgents?: readonly AgentKind[]
  onReselect?: () => void
  compact?: boolean
  popover?: boolean
  labeled?: boolean
  lockAgent?: boolean
  showFastTier?: boolean
  quickFor?: string
  disabled?: boolean
  onChange: (next: AgentModelSelection | null) => void
}

function findModel(models: readonly ModelOption[], modelId: string | null): ModelOption | undefined {
  if (!models.length) return undefined
  if (modelId) {
    const exact = models.find((m) => m.id === modelId)
    if (exact) return exact
  }
  return models.find((m) => m.isDefault) ?? models[0]
}

export function ModelPicker({
  value,
  fallback,
  allowInherit = false,
  inheritLabel = t('providers.follow') + ' · ' + t('common.default'),
  availableOnly = false,
  allowedAgents,
  onReselect,
  compact = false,
  popover = false,
  labeled = false,
  lockAgent = false,
  showFastTier = true,
  quickFor,
  disabled = false,
  onChange
}: ModelPickerProps) {
  useLanguage()
  const settings = useIIParkState((s) => s.settings)
  const providers = useIIParkState((s) => s.providers)
  const catalog = useIIParkState((s) => s.catalog)
  const [open, setOpen] = useState(false)

  const { kinds, selection } = useProviderChoices()
  const enabledKinds = allowedAgents ? kinds.filter(kind => allowedAgents.includes(kind)) : kinds
  const inherited = fallback ?? selection
  const effective = value ?? inherited
  const activeAgent = effective?.agentType
  const available = !!activeAgent && enabledKinds.includes(activeAgent)
  const inheritAllowed = availableOnly || !!inherited && enabledKinds.includes(inherited.agentType)
  // Keep an unavailable binding on the trigger only. It must never become a menu option.
  const agentOptions = providers.filter(p => enabledKinds.includes(p.id)).map(p => ({ value: p.id, label: p.name }))
  const unavailableLabel = activeAgent && !available
    ? (providers.find(p => p.id === activeAgent)?.name ?? engineLabel(activeAgent)) + ' · ' + t('common.unavailable')
    : undefined
  if (!activeAgent && !(availableOnly && allowInherit)) return <small>{t('providers.setup')}</small>
  const agentCatalog = activeAgent && catalog[activeAgent]
  const models = agentCatalog?.models ?? []
  const defaultModel = findModel(models, agentCatalog?.defaultModelId ?? null)
  const selectedModel = effective?.modelId ? models.find(m => m.id === effective.modelId) : defaultModel
  const efforts = effortOptions(selectedModel)
  const isInheriting = allowInherit && value === null
  const configuredEffort = effective?.reasoningEffort ?? null
  const selectedEffort = efforts.includes(configuredEffort) ? configuredEffort : null

  const buildForAgent = (kind: AgentKind): AgentModelSelection => {
    const cat = catalog[kind]
    const preferredId = settings?.defaultModelByAgent?.[kind] ?? cat?.defaultModelId ?? null
    const model = findModel(cat?.models ?? [], preferredId)
    const modelId = model?.id ?? preferredId
    const preferredEffort = settings?.defaultEffortByAgent?.[kind] ?? null
    const allowedEfforts = effortOptions(model)
    const reasoningEffort =
      preferredEffort && (!allowedEfforts.length || allowedEfforts.includes(preferredEffort))
        ? preferredEffort
        : null
    return {
      agentType: kind,
      modelId,
      reasoningEffort,
      serviceTier: 'default'
    }
  }

  const handleAgentChange = (raw: string) => {
    if (allowInherit && inheritAllowed && raw === '') {
      onChange(null)
      return
    }
    if (!enabledKinds.includes(raw as AgentKind)) return
    onChange(buildForAgent(raw as AgentKind))
  }

  const changeModel = (source: AgentModelSelection, modelId: string | null, model?: ModelOption) => {
    const allowed = effortOptions(model)
    const nextEffort = allowed.includes(source.reasoningEffort) ? source.reasoningEffort : null
    const nextTier =
      source.serviceTier === 'priority' && model?.supportsFastTier
        ? 'priority'
        : 'default'
    onChange({
      agentType: source.agentType,
      modelId,
      reasoningEffort: nextEffort,
      serviceTier: nextTier
    })
  }

  // One list for a narrow employee header. Only catalog entries from selectable engines
  // can be committed, even if a saved binding or the inherited default is now unavailable.
  if (quickFor) {
    const key = (kind: AgentKind, id: string) => JSON.stringify([kind, id])
    const choices = agentOptions.flatMap(({ value: kind, label: engine }) =>
      (catalog[kind]?.models ?? []).map(model => ({
        value: key(kind, model.id), kind, model,
        label: model.displayName || model.id, detail: engine
      })))
    const park = inherited && catalog[inherited.agentType]
    const parkId = inherited?.modelId ?? findModel(park?.models ?? [], park?.defaultModelId ?? null)?.id
    const follow = allowInherit && inherited && choices.find(c => c.kind === inherited.agentType && c.model.id === parkId)
    const options = follow ? [{ ...follow, value: '', detail: inheritLabel }, ...choices] : choices
    const selected = isInheriting ? '' : activeAgent && selectedModel ? key(activeAgent, selectedModel.id) : 'unavailable'
    const display = selectedModel?.displayName || effective?.modelId
    return <IIParkSelect
      className="dispatch-model" listClassName="dispatch-options dispatch-model-options" portalInDialog
      aria-label={quickFor + ' · ' + t('providers.model')}
      disabled={disabled} value={selected}
      placeholder={display ? display + ' · ' + t('common.unavailable') : unavailableLabel ?? t('providers.setup')}
      showSelectedContent
      options={options.map(({ value, label, detail }) => ({
        value, label: label + ' · ' + detail,
        content: <><Cpu size={14} aria-hidden /><bdi>{label}</bdi><small>{detail}</small></>
      }))}
      onChange={raw => {
        if (!raw && follow) return onChange(null)
        const choice = choices.find(c => c.value === raw)
        if (!choice) return
        const source = effective?.agentType === choice.kind ? effective : buildForAgent(choice.kind)
        changeModel(source, choice.model.id, choice.model)
      }}
    />
  }

  const handleEffortChange = (rawEffort: string) => {
    if (!activeAgent) return
    const reasoningEffort = (rawEffort || null) as ReasoningEffort | null
    onChange({
      agentType: activeAgent,
      modelId: effective?.modelId ?? null,
      reasoningEffort,
      serviceTier: effective?.serviceTier ?? 'default'
    })
  }

  const handleTierToggle = () => {
    if (!activeAgent) return
    const nextTier = effective?.serviceTier === 'priority' ? 'default' : 'priority'
    onChange({
      agentType: activeAgent,
      modelId: effective?.modelId ?? null,
      reasoningEffort: configuredEffort,
      serviceTier: nextTier
    })
  }

  const fast = effective?.serviceTier === 'priority'
  const modelOptions = models.map(m => ({ value: m.id, label: m.displayName || m.id }))
  if (effective?.modelId && !selectedModel && !availableOnly) {
    modelOptions.unshift({ value: effective.modelId, label: effective.modelId })
  }
  if (models.length || !effective?.modelId) {
    modelOptions.unshift({ value: '', label: defaultModel ? t('common.default') + ' · ' + defaultModel.displayName : t('providers.engine') + ' · ' + t('common.default') })
  }

  const picker = (
    <div className={`iipark-picker${compact ? ' is-compact' : ''}`} role="group" aria-label={t('providers.model')}>
      {labeled && !lockAgent && <small>{t('providers.engine')}</small>}
      {!lockAgent && <IIParkSelect
        aria-label={t('providers.engine')}
        disabled={disabled || !enabledKinds.length && !allowInherit}
        value={isInheriting ? '' : activeAgent ?? ''}
        onChange={handleAgentChange}
        onReselect={onReselect}
        placeholder={unavailableLabel}
        options={[
          ...(allowInherit ? [{ value: '', label: inheritAllowed ? inheritLabel : inheritLabel + ' · ' + t('common.unavailable'), disabled: !inheritAllowed }] : []),
          ...agentOptions
        ]}
      />}
      {!isInheriting && !available && lockAgent && <small>{t('providers.engine') + ' · ' + t('common.unavailable')}</small>}
      {!isInheriting && available && (
        <>
          {labeled && <small>{t('providers.model')}</small>}
          <IIParkSelect
            aria-label={t('providers.model')}
            className="picker-model"
            disabled={disabled || !models.length}
            value={effective?.modelId ?? ''}
            placeholder={availableOnly && models.length && !selectedModel ? effective?.modelId + ' · ' + t('common.unavailable') : undefined}
            onChange={id => effective && changeModel(effective, id || null, id ? findModel(models, id) : defaultModel)}
            onReselect={onReselect}
            options={modelOptions}
          />
          {labeled && efforts.length > 0 && <small>{t('providers.effort')}</small>}
          {efforts.length > 0 && (
            <IIParkSelect
              aria-label={t('providers.effort')}
              className="picker-effort"
              disabled={disabled}
              value={selectedEffort ?? ''}
              onChange={handleEffortChange}
              onReselect={onReselect}
              options={efforts.map(eff => ({
                value: eff ?? '', label: effortLabel(selectedModel, eff) ?? t('common.default')
              }))}
            />
          )}
          {labeled && showFastTier && selectedModel?.supportsFastTier && <small>{t('providers.speed')}</small>}
          {showFastTier && selectedModel?.supportsFastTier && (
            <button
              type="button"
              role="switch"
              aria-label={t('providers.fast')}
              aria-checked={fast}
              className="fast-tier"
              aria-disabled={disabled}
              onClick={disabled ? undefined : handleTierToggle}
              title={fast ? t('providers.fast') + ' → ' + t('providers.standard') : t('providers.standard') + ' → ' + t('providers.fast')}
            >
              <Zap aria-hidden size={15} fill={fast ? 'currentColor' : 'none'} />
              {fast ? t('providers.fast') + ' · ' + t('common.on') : t('providers.fast')}
            </button>
          )}
        </>
      )}
    </div>
  )
  if (!popover || !activeAgent) return picker
  return <div className="model-popover" onKeyDown={e => {
    if (open && e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.stopPropagation()
      setOpen(false)
      e.currentTarget.querySelector('button')?.focus()
    }
  }}>
    <SessionModelButton agent={activeAgent} model={selectedModel?.displayName || effective?.modelId || t('providers.defaultModel')}
      effort={effortLabel(selectedModel, selectedEffort ?? defaultModelEffort(selectedModel))} fast={showFastTier && fast}
      open={open} disabled={disabled} onClick={() => setOpen(!open)} />
    {open && <SessionModelOptions setOpen={setOpen}>{picker}</SessionModelOptions>}
  </div>
}
