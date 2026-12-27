import { t, useLanguage } from '../state/i18n.js'
import { installNotice, skillFailure } from './skillText.js'
import { useState } from 'react'
import { ChevronDown, RotateCcw, Trash2 } from 'lucide-react'
import { useLocalizedError } from '../state/useLocalizedError.js'
import type { SkillInstall, SkillInstallAction, SkillUpdate } from '../../shared/skill-library.js'
import { useIIParkStore } from '../state/store.js'

function UpdateDetails({ update }: { update: SkillUpdate }) {
  const { intlLocale } = useLanguage()
  const { files } = update
  const kind = (file: SkillUpdate['files'][number]) =>
    [file.path.startsWith('scripts/') && t('people.script'), file.executable && t('people.executable'), file.binary && t('people.binary')].filter(Boolean).join(' · ')
  const flagged = files.filter(f => kind(f))
  const fileRow = (file: SkillUpdate['files'][number]) => <div key={file.path} className="skill-file">
    <code dir="ltr" title={'SHA-256 ' + file.sha256}>{file.path}</code>
    <small>{kind(file) && kind(file) + ' · '}{file.size.toLocaleString(intlLocale)} B</small>
  </div>
  return <div className="skill-update">
    <strong>v{update.version} · {t('people.files')} · {files.length.toLocaleString(intlLocale)} · {files.reduce((n, f) => n + f.size, 0).toLocaleString(intlLocale)} B</strong>
    <p>{update.description}</p>
    {flagged.length > 0 && <details className="skill-runnable" open>
      <summary>{t('people.check')} · {flagged.length.toLocaleString(intlLocale)} · {[t('people.script'), t('people.executable'), t('people.binary')].join(' / ')} <ChevronDown size={12} /></summary>
      {flagged.map(fileRow)}
    </details>}
    <details>
      <summary>{t('campus.all')} · {t('people.files')} ({files.length.toLocaleString(intlLocale)})<ChevronDown size={12} /></summary>
      {files.map(fileRow)}
    </details>
    <code className="skill-hash">SHA-256 {update.digest}</code>
  </div>
}

export default function SkillInstalls({ installs, refresh }: {
  installs?: SkillInstall[]; refresh: () => Promise<void>
}) {
  useLanguage()
  const store = useIIParkStore()
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useLocalizedError()
  const [message, setMessage] = useState('')
  function clear() {
    setConfirm('')
    setError('')
    setMessage('')
  }
  async function run(action: SkillInstallAction) {
    clear()
    setBusy(true)
    try {
      const result = await window.iipark.skills.installs(store.spaceKey, action)
      setMessage(result.message ?? '')
      await store.refreshLibrary()
      await refresh()
    } catch (err) {
      setError(skillFailure(err))
    } finally {
      setBusy(false)
    }
  }

  return <div className="shelf-list skill-installs">
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{installNotice(message)}</p>}
    {busy && <p role="status">{t('people.processing')}</p>}
    <p>{t('people.backup')}</p>
    {!installs ? <p>{t('common.checking')}</p> : !installs.length && <p className="shelf-empty">{t('people.empty')}</p>}
    {installs?.map(item => {
      const pending = (['upgrade', 'rollback', 'uninstall'] as const).find(op => confirm === op + item.id)
      return <article key={item.id}>
        <strong>{item.name} · v{item.version}</strong>
        <p>{item.hasSource ? t('people.folder') : t('people.localCopy')}{item.modified ? ' · ' + t('people.modified') : ''}
          {item.missing ? ' · ' + t('people.broken') : item.update ? ' · ' + t('people.update') + ' v' + item.update.version : item.unavailable ? ' · ' + t('common.error') : item.hasSource ? ' · ' + t('people.current') : ''}</p>
        <code dir="ltr">{item.path}</code>
        {pending === 'upgrade' && item.update && <UpdateDetails update={item.update} />}
        <div className="shelf-tools">
          {pending ? <>
            <span>{pending === 'uninstall' ? (item.missing ? t('people.removeBroken') : t('people.archiveAsk')) : item.modified ? t('people.replace')
              : pending === 'rollback' ? t('people.rollback') + ' v' + item.previous + '?' : t('people.installAsk')}</span>
            <button type="button" className="small" disabled={busy} onClick={clear}>{t('common.cancel')}</button>
            <button type="button" className="small primary" disabled={busy} onClick={() => void run({
              action: pending, id: item.id, digest: item.update?.digest, currentDigest: item.currentDigest, replace: item.modified
            })}>{t('people.confirm')} · {pending === 'uninstall' ? t('common.remove') : pending === 'rollback' ? t('people.rollback') : t('people.update')}</button>
          </> : <>
            {item.update && <button type="button" className="small primary" disabled={busy} onClick={() => setConfirm('upgrade' + item.id)}>{t('people.check')}</button>}
            {item.previous && <button type="button" className="small" disabled={busy || !item.currentDigest}
              onClick={() => setConfirm('rollback' + item.id)}><RotateCcw size={13} />{t('people.rollback')} · v{item.previous}</button>}
            <button type="button" className="small danger" disabled={busy || (!item.currentDigest && !item.missing)}
              onClick={() => setConfirm('uninstall' + item.id)}><Trash2 size={13} />{t('common.remove')}</button>
          </>}
        </div>
      </article>
    })}
  </div>
}
