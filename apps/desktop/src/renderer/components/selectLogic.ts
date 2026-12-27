export interface IIParkOption {
  value: string
  label: string
  disabled?: boolean
}

/** A start index outside the list selects the first/last enabled option. */
export function nextOption(options: readonly IIParkOption[], start: number, step: 1 | -1): number {
  for (let i = 1; i <= options.length; i++) {
    const index = (start + step * i + options.length) % options.length
    if (!options[index].disabled) return index
  }
  return -1
}

export function menuWidth(anchor: number, content: number, viewport: number) {
  return Math.min(Math.max(anchor, Math.min(420, content), 156), viewport - 20)
}

export function placeMenu(
  anchor: Pick<DOMRect, 'left' | 'top' | 'bottom' | 'width'>,
  viewport: { width: number; height: number },
  content: { width: number; height: number }
) {
  const margin = 10
  const gap = 6
  const width = menuWidth(anchor.width, content.width, viewport.width)
  const left = Math.max(margin, Math.min(anchor.left, viewport.width - margin - width))
  const above = anchor.top - margin - gap
  const below = viewport.height - anchor.bottom - margin - gap
  const desired = Math.min(308, content.height)
  const up = desired > below && above > below
  const maxHeight = Math.max(0, Math.min(desired, up ? above : below))
  const top = up ? anchor.top - gap - maxHeight : anchor.bottom + gap
  return { left, top, width, maxHeight, up }
}
