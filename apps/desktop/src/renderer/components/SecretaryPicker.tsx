import type { Translate } from '../../shared/i18n.js'
import { commandErrors, personaLabel } from './peopleText.js'
import { ArrowRight, Check, PencilLine, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { SECRETARY_PRESETS, type SecretaryPresetId } from '../../shared/company.js'
import { brandLogo, drawSkyline, LinxiPortrait, PixelAvatar, receptionAvatar } from '../campus/pixels.js'
import { useHud, useIIParkStore } from '../state/store.js'
import { secretaryStyleHint } from './editionForms.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import '../styles/secretary-picker.css'

function OfficeWindow() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 124, 120)
    drawSkyline(ctx, {
      altitude: -5, azimuth: 270, daylight: .12, twilight: .55, sunlight: 0,
      cloud: 0, rain: 0, snow: 0, fog: 0, windDirection: 0, windSpeed: 0
    }, true)
  }, [])
  return <canvas ref={ref} className="secretary-sky" width={248} height={120} aria-hidden="true" />
}

export function SecretaryPicker({ onNotify }: { onNotify?: (message: string | ((translate: Translate) => string)) => void }) {
  const { intlLocale } = useLanguage()
  const store = useIIParkStore()
  const secretary = useHud('secretary')
  const first = secretary.presetId === null
  const [choice, setChoice] = useState<SecretaryPresetId>(SECRETARY_PRESETS[0].id)
  const selected = first ? choice : secretary.presetId
  const [drafts, setDrafts] = useState<Partial<Record<SecretaryPresetId | 'current', { name?: string; personality?: string }>>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useLocalizedError()
  const preset = SECRETARY_PRESETS.find(p => p.id === selected)
  const key = selected ?? 'current'
  const originalName = first && preset ? preset.name.zh : secretary.name
  const name = drafts[key]?.name ?? originalName
  const displayName = name.trim() || originalName
  const avatar = first && preset ? preset.avatar : secretary.avatar
  const persona = first ? preset?.persona : secretary.persona
  const personality = drafts[key]?.personality ?? persona?.personality ?? ''
  const personalityChanged = first || personality.trim() !== (secretary.persona?.personality ?? '')
  const nameChanged = first || name.trim() !== secretary.name
  const canSave = !saving && !!name.trim() && (nameChanged || personalityChanged) && (!personalityChanged || !!personality.trim())

  function select(id: SecretaryPresetId) {
    setChoice(id)
    setError('')
  }

  function edit(field: 'name' | 'personality', value: string) {
    setDrafts(prev => ({ ...prev, [key]: { ...prev[key], [field]: value.replace(/[\r\n]+/g, ' ') } }))
    setError('')
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      const result = await store.command({
        action: 'secretary_profile',
        ...(first && { presetId: choice }),
        ...(nameChanged && { name: name.trim() }),
        ...(personalityChanged && { personality: personality.trim() })
      })
      if (!result.ok) {
        setError(result.errors?.length ? commandErrors(result.errors, result.errorNotices) : tr => tr('common.saveError'))
        return
      }
      onNotify?.(tr => tr('app.secretary') + ' · ' + tr('people.saved'))
    } catch (err) {
      setError(err instanceof Error && err.message ? ipcError(err) : tr => tr('common.saveError'))
    } finally {
      setSaving(false)
    }
  }

  return <form className="secretary-picker" onSubmit={save}>
    <div className="secretary-preview">
      <div className="secretary-scene">
        <OfficeWindow />
        <LinxiPortrait key={selected} id="secretary-preview" avatar={avatar} ariaLabel={displayName + ' · ' + t('campus.portrait')} />
      </div>
      <div className="secretary-signature" aria-live="polite">
        <PixelAvatar avatar={receptionAvatar(avatar)} full size={46} pixelOnly />
        <div><strong title={displayName}>{displayName}</strong><span>{persona ? personaLabel(persona) : secretary.title}</span></div>
      </div>
    </div>
    <div className="secretary-options">
      {first && <div className="secretary-intro">
        <h1><img src={brandLogo} alt="IIPark" draggable={false} />{t('people.pick')}</h1>
        <p>{t('people.pickHelp')}</p>
      </div>}
      {first && <div className="secretary-candidates" role="group" aria-label={t('people.pick')}>
        {SECRETARY_PRESETS.map(p => <button key={p.id} type="button" disabled={saving}
          aria-pressed={p.id === selected} onClick={() => select(p.id)}>
          <span className="secretary-thumb" aria-hidden="true">
            <LinxiPortrait id={'candidate-' + p.id} avatar={p.avatar} />
          </span>
          <strong>{p.name.zh}</strong>
          <small>{p.persona.gender === 'female' ? t('people.female') : t('people.male')} · {t('people.' + p.id)}</small>
          {p.id === selected && <Check size={15} strokeWidth={3} />}
        </button>)}
      </div>}
      <div className="secretary-fields">
        <label className="secretary-name"><span>{t('people.name')}</span>
          <input dir="auto" value={name} disabled={saving} onChange={e => edit('name', e.target.value)}
            placeholder={t('people.name')} maxLength={24} required />
        </label>
        <div className="secretary-editor">
          <div>
            <label htmlFor="secretary-personality"><PencilLine size={15} />{t('people.personality')}</label>
            <small dir="ltr">{personality.length.toLocaleString(intlLocale)} / {(100).toLocaleString(intlLocale)}</small>
            {preset && <button type="button" className="ghost small" disabled={saving || personality === preset.persona.personality}
              onClick={() => edit('personality', preset.persona.personality)}><RotateCcw size={13} />{t('settings.reset')}</button>}
          </div>
          <textarea id="secretary-personality" dir="auto" rows={3} value={personality} disabled={saving}
            placeholder={t('people.how')} onChange={e => edit('personality', e.target.value)} maxLength={100} required={!!persona} />
        </div>
      </div>
      {error && <p className="danger" role="alert">{error}</p>}
      <div className="secretary-submit">
        {first ? <small>{t('people.edit')} · {t('common.settings')} / {t('app.secretary')}</small>
          : <small>{t('people.nextTurn')}{secretaryStyleHint && <><br />{secretaryStyleHint}</>}</small>}
        <button className="primary" disabled={!canSave}>
          {saving ? t('common.saving') : first ? <>{t('people.enter')}<ArrowRight size={16} /></> : t('common.save')}
        </button>
      </div>
    </div>
  </form>
}
