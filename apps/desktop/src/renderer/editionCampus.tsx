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
const nope = () => false
const EMPTY_PROPS = {}

export const editionGuideSteps = [] as const

export function useCampusEdition({ active }: CampusContext) {
  return {
    dismiss: close, closePanel: close, escape: nope, modalOpen: false,
    canWalk: active, canvasProps: EMPTY_PROPS, secretaryProps: EMPTY_PROPS,
    focusedRoom: undefined, toolbar: null, dialogue: null, panel: null,
    modal: null, bossDetails: null
  }
}
