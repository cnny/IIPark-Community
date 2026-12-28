import { useLanguage } from '../state/i18n.js'
import { approvalDescription, approvalLabel } from '../state/taskDetail.js'
import type { Translate } from '../../shared/i18n.js'
import { Ban, Check, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import type { ApprovalFormField, ApprovalFormValues, ApprovalOption, LocalMessageBlock } from '../../shared/types.js'
import type { AnswerPrompt } from './WorkTrace.js'

type Request = Extract<LocalMessageBlock, { type: 'approval' }>

// Permission kinds supply an accessible fallback for otherwise empty buttons.
// They do not determine whether a provider-supplied label is application copy.
const choiceKeys = {
  allow_once: 'work.allowOnce', allow_always: 'work.allowSession',
  reject_once: 'work.deny', reject_always: 'work.alwaysDeny'
} as const

export function approvalActionName(kind: ApprovalOption['kind'], t: Translate) {
  return t(choiceKeys[kind])
}

export function ApprovalIcon({ kind }: Pick<ApprovalOption, 'kind'>) {
  const Icon = { allow_once: Check, allow_always: ShieldCheck, reject_once: X, reject_always: Ban }[kind]
  return <Icon size={15} />
}

function Field({ field, name }: { field: ApprovalFormField; name: string }) {
  const { t } = useLanguage()
  const [preview, setPreview] = useState<string>()
  const { label, type, format, required, options, min, max } = field
  const caption = <><bdi>{label}</bdi>{required && <span className="gold"> *</span>}</>
  const hint = field.description && <small>{field.description}</small>
  if (type === 'array') return <fieldset>
    <legend>{caption}</legend>
    {hint}
    <div className="work-options">{options?.map((o, i) => <label key={i}>
      <input name={name} type="checkbox" value={i} />
      <span><bdi>{o.label}</bdi>{o.preview && <pre>{o.preview}</pre>}</span>
    </label>)}</div>
  </fieldset>
  const numeric = type === 'integer' || type === 'number'
  const inputType = numeric ? 'number' : format === 'email' || format === 'date' ? format
    : format === 'uri' ? 'url' : format === 'date-time' ? 'datetime-local' : 'text'
  return <label>
    <span>{caption}</span>
    {hint}
    {options || type === 'boolean'
      ? <select name={name} required={required} defaultValue="" onChange={e => setPreview(options?.[e.target.selectedIndex - 1]?.preview)}>
          <option value="">{t('main.option')}</option>
          {options ? options.map((o, i) => <option key={i} value={i}>{o.label}</option>) :
            <><option value="true">{t('work.yes')}</option><option value="false">{t('work.no')}</option></>}
        </select>
      : <input dir={inputType === 'text' ? 'auto' : undefined} name={name} type={inputType} required={required} min={min} max={max}
          step={type === 'number' ? 'any' : type === 'integer' ? 1 : undefined} minLength={field.minLength} maxLength={field.maxLength} />}
    {preview && <pre>{preview}</pre>}
  </label>
}

export function ApprovalForm({ prompt, answer, busy }: { prompt: Request; answer: AnswerPrompt; busy?: boolean }) {
  const { t, intlLocale, locale } = useLanguage()
  const [error, setError] = useState<{ label: string; key: 'work.min' | 'work.max'; count: number }>()
  const fields = prompt.form!.fields
  const accept = (form: HTMLFormElement, id: string) => {
    if (busy || !form.reportValidity()) return
    const data = new FormData(form)
    const values: ApprovalFormValues = {}
    for (const [i, field] of fields.entries()) {
      const entries = data.getAll('field' + i).map(String)
      const value = entries[0]
      if (field.type === 'array') {
        if (!entries.length && !field.required) continue
        if (field.min != null && entries.length < field.min) return setError({ label: field.label, key: 'work.min', count: field.min })
        if (field.max != null && entries.length > field.max) return setError({ label: field.label, key: 'work.max', count: field.max })
        values[field.name] = entries.map(index => field.options![Number(index)]!.value)
      } else if (value) {
        values[field.name] = field.type === 'boolean' ? value === 'true'
          : field.type !== 'string' ? Number(value)
          : field.options ? field.options[Number(value)]!.value
          : field.format === 'date-time' ? new Date(value).toISOString() : value
      }
    }
    setError(undefined)
    answer(prompt, id, undefined, undefined, values)
  }
  return <form className="work-form" autoComplete="off" onSubmit={e => e.preventDefault()} onChange={() => setError(undefined)}>
    {fields.map((field, i) => <Field key={field.name} field={field} name={'field' + i} />)}
    {error && <small className="danger" role="alert"><bdi>{error.label}</bdi> · {t(error.key, { n: error.count.toLocaleString(intlLocale) })}</small>}
    <div className="work-options">{prompt.options.map(o => {
      const label = approvalLabel(o, locale)
      const description = approvalDescription(o, locale)
      return <button type="button" key={o.optionId}
        aria-label={label ? undefined : o.kind === 'allow_once' ? t('work.submitAllow') : approvalActionName(o.kind, t)}
        data-kind={o.kind} className="small" disabled={busy} onClick={e => o.kind === 'allow_once'
          ? accept(e.currentTarget.form!, o.optionId) : answer(prompt, o.optionId)}>
        <ApprovalIcon kind={o.kind} /><span>{label}{description && <small>{description}</small>}</span>
      </button>
    })}</div>
  </form>
}
