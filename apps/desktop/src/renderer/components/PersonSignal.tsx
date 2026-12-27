import { t, useLanguage } from '../state/i18n.js'
import { Check, Hand, Hourglass, MessagesSquare, PencilLine } from 'lucide-react'
import type { PersonActivity } from '../../shared/company.js'
import '../styles/person-signal.css'

export const activityLabel: Record<PersonActivity, string> = {
  get thinking() { return t('campus.thinking') },
  get speaking() { return t('people.speaking') },
  get listening() { return t('people.listening') },
  get whisper() { return t('people.whisper') },
  get writing() { return t('people.writing') },
  get submitted() { return t('people.submitted') },
  get request() { return t('people.request') },
  get waiting() { return t('campus.waitYou') }
}

export function PersonSignal({ activity }: { activity?: PersonActivity }) {
  useLanguage()
  if (!activity || activity === 'listening') return null
  const icon = {
    request: Hand, writing: PencilLine, submitted: Check, waiting: Hourglass, whisper: MessagesSquare
  }
  const Icon = activity === 'thinking' || activity === 'speaking' ? null : icon[activity]
  return <span className="person-signal" data-activity={activity} role="img"
    aria-label={activityLabel[activity]} title={activityLabel[activity]}>
    {Icon ? <Icon size={14} strokeWidth={2.4} /> : <><i /><i /><i /></>}
  </span>
}
