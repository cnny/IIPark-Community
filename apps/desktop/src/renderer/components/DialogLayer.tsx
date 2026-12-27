import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'

const tabbable = 'button:enabled, input:enabled, textarea:enabled, a[href], summary, [tabindex="0"]'

/** Preserve the parent dialog and its trigger when opening a nested sheet. */
export function DialogLayer({ active = true, ...props }: HTMLAttributes<HTMLDivElement> & { active?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!active) return
    const layer = ref.current!
    const previous = document.activeElement
    const behind = Array.from(document.querySelectorAll<HTMLElement>(
      '#root > header, #root > main, #root > .iipark-backdrop'
    )).filter(el => el !== layer && !el.inert)
    behind.forEach(el => { el.inert = true })
    if (!layer.contains(previous)) layer.querySelector<HTMLElement>('.close')?.focus({ preventScroll: true })

    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || layer.inert) return
      const items = Array.from(layer.querySelectorAll<HTMLElement>(tabbable))
        .filter(node => node.getClientRects().length && node.tabIndex >= 0 && !node.closest('[inert]'))
      const edge = event.shiftKey ? items[0] : items.at(-1)
      if (edge === document.activeElement || !layer.contains(document.activeElement)) {
        event.preventDefault()
        const destination = event.shiftKey ? items.at(-1) : items[0]
        destination?.focus()
      }
    }
    document.addEventListener('keydown', trap)
    return () => {
      document.removeEventListener('keydown', trap)
      behind.forEach(el => { el.inert = false })
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [active])

  return <div {...props} ref={ref} />
}
