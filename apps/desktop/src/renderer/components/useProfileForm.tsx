import { useLanguage } from '../state/i18n.js'
import { BriefcaseBusiness, ClipboardList, UserRound } from 'lucide-react'
import type { Translate } from '../../shared/i18n.js'
import { useLocalizedError } from '../state/useLocalizedError.js'
import { useId, useRef, useState, type FormEvent } from 'react'
import { BOSS_ID } from '../../shared/company.js'
import { useIIParkState } from '../state/store.js'

export interface ProfileModalProps {
  botId: string
  onClose: () => void
  onNotify: (msg: string | ((translate: Translate) => string)) => void
}

export function useProfileForm(botId: string) {
  const { t } = useLanguage()
  const isBoss = botId === BOSS_ID
  const member = useIIParkState((s) => (!isBoss ? s.hud?.roster.find((r) => r.botId === botId) : undefined))
  const config = useIIParkState((s) => s.hud?.config)
  const fieldId = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const nameLabel = isBoss ? 'settings.bossName' : 'people.name'
  const initialName = isBoss ? config?.bossName ?? '我' : member?.name ?? ''
  const initialTitle = isBoss ? '创始人 / BOSS' : member?.title ?? ''
  const initialPurpose = member?.purpose ?? ''
  const [name, setName] = useState(initialName)
  const [title, setTitle] = useState(initialTitle)
  const [purpose, setPurpose] = useState(initialPurpose)
  const [error, setError] = useLocalizedError()

  function readProfile() {
    const cleanName = name.trim()
    if (!cleanName || cleanName.length > 24) {
      setError(tr => tr('settings.length', { value: tr(nameLabel) }))
      nameInput.current?.focus()
      return
    }
    if (!isBoss && (!title.trim() || title.trim().length > 24)) {
      setError(tr => tr('settings.length', { value: tr('people.title') }))
      titleInput.current?.focus()
      return
    }
    setError(null)
    return { name: cleanName, title: title.trim(), purpose: purpose.trim() }
  }

  // Native required-field popups follow the browser locale and block onSubmit.
  // Keep required semantics but show the same live error as for whitespace-only input.
  function onInvalid(event: FormEvent<HTMLInputElement>) {
    event.preventDefault()
    readProfile()
  }

  const fields = <>
    <div style={{ display: 'grid', gridTemplateColumns: isBoss ? '1fr' : '1fr 1fr', gap: 10 }}>
      <div className="iipark-field">
        <label className="profile-label" htmlFor={fieldId + '-name'}><UserRound size={15} />{t(nameLabel)}</label>
        <input
          id={fieldId + '-name'} ref={nameInput} onInvalid={onInvalid}
          dir="auto" value={name}
          aria-label={t(nameLabel)}
          onChange={(e) => setName(e.target.value)}
          maxLength={24}
          required
        />
      </div>
      {!isBoss && (
        <div className="iipark-field">
          <label className="profile-label" htmlFor={fieldId + '-title'}><BriefcaseBusiness size={15} />{t('people.title')}</label>
          <input
            id={fieldId + '-title'} ref={titleInput} onInvalid={onInvalid}
            aria-label={t('people.title')}
            dir="auto" value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={24}
            required
          />
        </div>
      )}
    </div>

    {!isBoss && (
      <div className="iipark-field">
        <label className="profile-label" htmlFor={fieldId + '-purpose'}><ClipboardList size={15} />{t('people.purpose')}</label>
        <textarea
          id={fieldId + '-purpose'}
          aria-label={t('people.purpose')}
          rows={2}
          dir="auto" value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          maxLength={1000}
        />
      </div>
    )}
  </>
  return { member, config, isBoss, name, title, readProfile, fields, error, setError }
}
