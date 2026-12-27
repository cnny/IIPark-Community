import { ArrowLeft, ArrowRight, Check, Settings } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { shortcutActions } from '../../shared/shortcuts.js'
import { LinxiPortrait } from '../campus/pixels.js'
import { editionGuideSteps } from '../editionCampus.js'
import { useLanguage } from '../state/i18n.js'
import { useHud } from '../state/store.js'
import { shortcutFromEvent, useShortcuts } from '../state/shortcuts.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import '../styles/campus-guide.css'

function PixelHand() {
  return <svg className="guide-hand" viewBox="0 0 24 28" fill="none" shapeRendering="crispEdges" aria-hidden="true">
    <path fill="#161b2e" d="M9 1h4v1h1v7h3v1h3v2h2v2h1v5h-1v2h-1v2h-1v4H8v-4H6v-2H4v-2H2v-2H1v-5h1v-1h4v1h2V2h1z" />
    <path fill="#fff8e8" d="M10 3h2v11h1v-3h3v4h1v-3h2v4h1v-2h1v5h-1v2h-1v1H9v-1H7v-2H5v-2H3v-4h2v1h2v2h2V4h1z" />
    <path fill="#dbc3a5" d="M20 16h1v3h-1v2h-1v1H9v-1h8v-1h2v-2h1zM7 16h2v2H7zM10 4h1v9h-1z" />
    <path fill="#ffcb76" d="M10 23h8v2h-8zM4 4h2v2H4zM2 2h2v2H2zM16 4h2v2h-2zM18 2h2v2h-2z" />
  </svg>
}

export function CampusGuide({ active, onClose }: { active: boolean; onClose: () => void }) {
  const { t, intlLocale } = useLanguage()
  const secretary = useHud('secretary')
  const { label, shortcuts } = useShortcuts()
  const { kinds } = useProviderChoices()
  const [index, setIndex] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const steps = [
    { target: 'secretary', label: t('app.secretary'), text: <>
      <b>{t('campus.welcome')}</b> {t('campus.guideCall')}
      {shortcuts.secretary && <> <kbd dir="ltr">{label('secretary')}</kbd></>}
    </> },
    { target: 'projects', label: t('app.projects'), text: <>
      <b>{t('app.projects')}</b><br />{t('campus.guideProjects')}
    </> },
    { target: 'hire', label: t('app.staff'), text: <>
      <b>{t('app.staff')}</b><br />{t('campus.guideHire')}
    </> },
    { target: 'staff', label: t('campus.staff'), text: <>
      <b>{t('campus.staff')}</b><br />{t('campus.guideStaff')}
    </> },
    { target: 'office', label: t('campus.office'), text: <>
      <b>{t('campus.office')}</b><br />{t('campus.guideOffice')}
      {shortcuts.audience && <> {t('app.audience')} <kbd dir="ltr">{label('audience')}</kbd></>}
    </> },
    ...editionGuideSteps,
    { target: 'settings', label: t('common.settings') + ' · ' + t('campus.connect'), text: <>
      <b>{t('common.settings')}</b><br />{t(kinds.length ? 'campus.guideReady' : 'campus.guideSetup')}
    </> }
  ] as const
  const step = steps[index]!
  const last = index === steps.length - 1
  const connect = last && !kinds.length

  useLayoutEffect(() => {
    if (!active) return
    const layer = dialog.current!
    layer.showModal()
    next.current?.focus()
    return () => layer.close()
  }, [active])

  function advance() {
    if (last) onClose()
    else setIndex(index + 1)
  }

  // Release the modal before handing focus to the real campus control.
  function openTarget() {
    const target = document.querySelector<HTMLButtonElement>(`[data-guide="${step.target}"]`)
    dialog.current?.close()
    advance()
    target?.click()
  }

  if (!active) return null
  // Escape closing a campus panel must not also dismiss the newly resumed guide.
  return <dialog ref={dialog} className="campus-guide" aria-label={t('campus.guide')} aria-describedby="guide-words"
    closedby="none" onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!event.repeat) onClose()
        return
      }
      const action = shortcutActions.find(id => id === step.target)
      if (event.code && action && shortcutFromEvent(event.nativeEvent) === shortcuts[action]) {
        event.preventDefault()
        if (!event.repeat) openTarget()
      }
    }}>
    <button type="button" className="guide-target" style={{ positionAnchor: '--guide-' + step.target }}
      aria-label={t('campus.open') + ' · ' + step.label} onClick={openTarget} data-bottom={step.target === 'staff' || step.target === 'office'}>
      <PixelHand />
    </button>
    <div className="guide-scene">
      <div className="guide-speaker" aria-hidden="true">
        <LinxiPortrait id="guide-portrait" avatar={secretary.avatar}
          mood={step.target === 'hire' ? 'hire' : step.target === 'projects' ? 'plan' : 'listen'} />
      </div>
      <div className="guide-speech">
        <div className="guide-heading">
          <strong title={secretary.name}>{secretary.name}</strong><span>{t('app.secretary')}</span>
          <div className="guide-progress" aria-label={(index + 1).toLocaleString(intlLocale) + ' / ' + steps.length.toLocaleString(intlLocale)}>
            {steps.map((item, i) => <i key={item.target} data-current={i === index} data-past={i < index} />)}
          </div>
        </div>
        <p id="guide-words" aria-live="polite" aria-atomic="true"><span key={step.target}>{step.text}</span></p>
        <div className="guide-actions">
          {(!last || connect) && <button type="button" className="ghost guide-skip" onClick={onClose}>{last ? t('campus.later') : t('campus.skip')}</button>}
          {index > 0 && <button type="button" className="ghost" onClick={() => setIndex(index - 1)}><ArrowLeft size={15} />{t('campus.back')}</button>}
          <button ref={next} type="button" className="primary" onClick={connect ? openTarget : advance}>
            {connect ? <><Settings size={16} />{t('campus.connect')}</> : last ? <>{t('common.done')}<Check size={16} /></> : <>{t('campus.next')}<ArrowRight size={16} /></>}
          </button>
        </div>
      </div>
    </div>
  </dialog>
}
