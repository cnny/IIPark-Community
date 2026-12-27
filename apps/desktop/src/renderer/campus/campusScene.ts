import type { CampusPlot } from '../../shared/campusLayout.js'
import { plotCenter, type CampusCell } from '../../shared/landmarkPaths.js'

export interface Camera {
  w: number; h: number; cx: number; cy: number; scale: number
  manual: boolean; hoveredCell?: CampusCell
}

export type Drag = { anchor?: CampusCell; adjust: boolean }
export type BindPlate = (key: string) => (el: HTMLButtonElement | null) => void

export interface CampusPod extends CampusPlot {
  x: number
  y: number
  top: number
}

export function projectPlot(plot: CampusPlot): CampusPod {
  const [x, y] = plotCenter(plot)
  return { ...plot, x, y, top: y }
}

export function handleRoomClick(
  hit: { type: 'room'; roomId: string } | null,
  selectedRoomId: string | undefined,
  onSelectRoom: (roomId?: string) => void
) {
  if (!hit || hit.roomId !== selectedRoomId) onSelectRoom(hit?.roomId)
}
