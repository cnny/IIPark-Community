import { useLanguage } from '../state/i18n.js'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { menuWidth, nextOption, placeMenu, type IIParkOption } from './selectLogic.js'

interface IIParkSelectProps {
  'aria-label': string
  options: readonly (IIParkOption & { content?: ReactNode })[]
  value: string
  onChange: (value: string) => void
  onReselect?: () => void
  placeholder?: string
  disabled?: boolean
  className?: string
  listClassName?: string
  showSelectedContent?: boolean
  portalInDialog?: boolean
}

export function IIParkSelect({
  'aria-label': label, options, value, onChange, onReselect, placeholder, disabled, className = '',
  listClassName, showSelectedContent, portalInDialog
}: IIParkSelectProps) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const search = useRef({ text: '', time: 0 })
  const [expanded, setExpanded] = useState(false)
  const [cursor, setCursor] = useState(-1)
  const keyboard = useRef(true)
  const previousValue = useRef(value)
  const selected = options.findIndex(o => o.value === value)
  const first = nextOption(options, -1, 1)
  const initialCursor = selected >= 0 && !options[selected].disabled ? selected : first
  const inactive = disabled || first < 0
  const open = expanded && !inactive
  const active = options[cursor] && !options[cursor].disabled ? cursor : first
  const { t } = useLanguage()
  const display = options[selected]?.label ?? placeholder ?? (value || t('common.noOptions'))

  useLayoutEffect(() => {
    // An external update can also move the anchor (for example, a direction change).
    const changed = previousValue.current !== value
    previousValue.current = value
    if (!open) {
      setExpanded(false)
      search.current.text = ''
      return
    }
    if (changed) {
      keyboard.current = true
      search.current.text = ''
      setCursor(initialCursor)
    }
    const button = trigger.current!
    const list = menu.current!
    const position = () => {
      const anchor = button.getBoundingClientRect()
      if (anchor.bottom <= 0 || anchor.top >= innerHeight || !anchor.width) {
        setExpanded(false)
        return
      }
      // Measure at the final width: account emails and model labels can span multiple lines.
      const scrollTop = list.scrollTop
      list.style.width = 'max-content'
      list.style.maxHeight = 'none'
      const viewport = { width: innerWidth, height: innerHeight }
      const width = menuWidth(anchor.width, list.offsetWidth + 2, viewport.width)
      list.style.width = width + 'px'
      const bounds = placeMenu(anchor, viewport, { width, height: list.offsetHeight })
      list.dataset.side = bounds.up ? 'top' : 'bottom'
      Object.assign(list.style, {
        left: bounds.left + 'px', top: bounds.top + 'px',
        width: bounds.width + 'px', maxHeight: bounds.maxHeight + 'px'
      })
      list.scrollTop = scrollTop
    }
    const outside = (e: Event) => {
      if (!e.composedPath().includes(list) && !e.composedPath().includes(button)) setExpanded(false)
    }
    const reposition = (e: Event) => {
      if (e.target !== list && e.target instanceof Node && e.target.contains(button)) position()
    }
    const close = () => setExpanded(false)
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) close()
    })
    visibility.observe(button)
    position()
    const observer = new ResizeObserver(position)
    observer.observe(button)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('click', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('scroll', reposition, true)
    document.addEventListener('animationend', reposition, true)
    window.addEventListener('resize', position)
    window.addEventListener('blur', close)
    return () => {
      visibility.disconnect()
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('click', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('scroll', reposition, true)
      document.removeEventListener('animationend', reposition, true)
      window.removeEventListener('resize', position)
      window.removeEventListener('blur', close)
    }
  }, [open, options.length, value, label, initialCursor])

  useLayoutEffect(() => {
    if (open && keyboard.current) menu.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [open, active, value])

  const show = () => {
    trigger.current?.focus({ preventScroll: true })
    keyboard.current = true
    setCursor(initialCursor)
    setExpanded(true)
  }

  const commit = (index: number) => {
    const option = options[index]
    if (!option || option.disabled) return
    setExpanded(false)
    trigger.current?.focus({ preventScroll: true })
    if (value !== option.value) onChange(option.value)
    else onReselect?.()
  }

  const handleKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (inactive || e.nativeEvent.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey) return
    keyboard.current = true
    switch (e.key) {
      case 'Tab':
        setExpanded(false)
        return
      case 'Escape':
        if (!open) return
        setExpanded(false)
        break
      case 'Enter':
      case ' ':
        if (!e.repeat) open ? commit(active) : show()
        break
      case 'ArrowUp':
      case 'ArrowDown':
        if (open) setCursor(nextOption(options, active, e.key === 'ArrowUp' ? -1 : 1))
        else show()
        break
      case 'Home':
      case 'End':
        setExpanded(true)
        setCursor(e.key === 'Home' ? first : nextOption(options, options.length, -1))
        break
      default: {
        if (e.key.length !== 1 || e.altKey) return
        const prev = search.current
        const text = (e.timeStamp - prev.time < 650 ? prev.text : '') + e.key.toLowerCase()
        search.current = { text, time: e.timeStamp }
        const match = options.findIndex(o => !o.disabled && o.label.toLowerCase().startsWith(text))
        if (match >= 0) {
          setCursor(match)
          setExpanded(true)
        }
      }
    }
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <>
      <button type="button" role="combobox" ref={trigger}
        className={`iipark-select ${className}`} disabled={first < 0} aria-disabled={inactive} title={display}
        aria-label={label} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}
        onKeyDown={handleKey} onClick={inactive ? undefined : () => open ? setExpanded(false) : show()}>
        <span>{showSelectedContent ? options[selected]?.content ?? display : display}</span><ChevronDown size={14} aria-hidden />
      </button>
      {open && createPortal(
        <div className={listClassName ? `iipark-options ${listClassName}` : 'iipark-options'}
          ref={menu} id={id} role="listbox" aria-label={label}
          onMouseDown={e => e.preventDefault()}>
          {options.map((option, index) => (
            <div key={option.value} id={`${id}-${index}`} role="option"
              aria-selected={index === selected} aria-disabled={!!option.disabled}
              className={index === active ? 'highlight' : ''}
              onPointerMove={e => {
                if (option.disabled || e.pointerType !== 'mouse') return
                keyboard.current = false
                setCursor(index)
              }}
              onClick={() => commit(index)}>
              <span>{option.content ?? option.label}</span>
              {index === selected && <Check size={16} strokeWidth={2.4} aria-hidden />}
            </div>
          ))}
        </div>,
        // Keep the list in the modal's accessibility tree, outside its scroll area.
        (portalInDialog && trigger.current?.closest('[role="dialog"]')) || document.body
      )}
    </>
  )
}
