import { t } from '../state/i18n.js'
import type { ReactNode } from 'react'
import type { AvatarSpec, RobotState } from '../../shared/company.js'

export const profileAction = { icon: 'settings', get title() { return t('people.edit') + ' · ' + t('people.profile') }, get employee() { return t('people.profile') } } as const
export function hasPortrait(_avatar: AvatarSpec) { return false }

interface RobotProps {
  id: string
  source: RobotState['source']
  fallback?: ReactNode
}

export function RobotPortrait({ fallback }: RobotProps) {
  return fallback ?? null
}
