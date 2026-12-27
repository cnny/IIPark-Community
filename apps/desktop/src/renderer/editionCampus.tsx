import type { RefObject } from 'react'

interface CampusContext {
  quotas: import('./components/campusQuota.js').CampusQuota[]
  active: boolean
  queued: boolean
  arrivals: RefObject<unknown>
  notify: (message: string) => void
  showOverview: (focus: boolean) => void
}

const close = () => {}

export const editionGuideSteps = [] as const

export function useCampusEdition({ active }: CampusContext) {
  return {
    dismiss: close, closePanel: close, escape: () => false, modalOpen: false,
    canWalk: active, canvasProps: {}, secretaryProps: {},
    focusedRoom: undefined, toolbar: null, dialogue: null, panel: null,
    modal: null, bossDetails: null
  }
}
