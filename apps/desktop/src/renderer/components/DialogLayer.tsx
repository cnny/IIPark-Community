import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'

const tabbable = 'button:enabled, input:enabled, textarea:enabled, a[href], summary, [tabindex="0"]'

/** Preserve the parent dialog and its trigger when opening a nested sheet. */
export function DialogLayer({
  active = true,
  onEscape,
  ...props
}: HTMLAttributes<HTMLDivElement> & { active?: boolean; onEscape?: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const onEscapeRef = useRef(onEscape)
  onEscapeRef.current = onEscape

  useLayoutEffect(() => {
    if (!active) return
    const layer = ref.current!
    const previous = document.activeElement
    const behind = Array.from(document.querySelectorAll<HTMLElement>(
      '#root > header, #root > main, #root > .iipark-backdrop'
    )).filter(el => el !== layer && !el.contains(layer) && !el.inert)
    behind.forEach(el => { el.inert = true })
    if (!layer.contains(previous)) layer.querySelector<HTMLElement>('.close')?.focus({ preventScroll: true })

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || layer.inert || layer.closest('[inert]')) return
      if (event.key === 'Escape') {
        if (!onEscapeRef.current || event.isComposing || event.keyCode === 229) return
        event.preventDefault()
        event.stopPropagation()
        onEscapeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = Array.from(layer.querySelectorAll<HTMLElement>(tabbable))
        .filter(node => node.getClientRects().length && node.tabIndex >= 0 && !node.closest('[inert]'))
      const edge = event.shiftKey ? items[0] : items.at(-1)
      if (edge === document.activeElement || !layer.contains(document.activeElement)) {
        event.preventDefault()
        const destination = event.shiftKey ? items.at(-1) : items[0]
        destination?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      behind.forEach(el => { el.inert = false })
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [active])

  return <div {...props} ref={ref} />
}
