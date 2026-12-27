import { ipcError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import { DialogLayer } from './DialogLayer.js'
import { Contact, Save, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useProfileForm, type ProfileModalProps } from './useProfileForm.js'
import { useIIParkStore } from '../state/store.js'

export function ProfileModal({ botId, onClose, onNotify }: ProfileModalProps) {
  useLanguage()
  const store = useIIParkStore()
  const { member, isBoss, fields, readProfile, error, setError } = useProfileForm(botId)
  const [busy, setBusy] = useState(false)

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    const profile = readProfile()
    if (!profile) return
    setBusy(true)
    try {
      await store.command(isBoss
        ? { action: 'set_ui', bossName: profile.name }
        : { action: 'update_employee', botId, ...profile })
      onNotify(tr => (isBoss ? tr('settings.bossName') : profile.name) + ' · ' + tr('people.saved'))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : tr => tr('common.saveError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogLayer
      className="iipark-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section className="iipark-dialog" role="dialog" aria-modal="true" aria-label={t('people.profile')}>
        <div className="iipark-dialog-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Contact size={17} className="gold" />
            <h2>{isBoss ? t('settings.bossName') : member?.name + ' · ' + t('people.profile')}</h2>
          </div>
          <button type="button" className="close" aria-label={t('common.close')} onClick={onClose}>
            <X size={16} aria-hidden />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} style={{ display: 'contents' }}>
          <div className="iipark-dialog-body">
            {error && (
              <div className="inline-error" role="alert">
                {error}
              </div>
            )}

            <div style={{ display: 'grid', gap: 14 }}>
              {fields}
            </div>
          </div>

          <div className="iipark-dialog-foot">
            <button type="button" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="primary" disabled={busy}>
              <Save size={16} />
              {busy ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </form>
      </section>
    </DialogLayer>
  )
}
