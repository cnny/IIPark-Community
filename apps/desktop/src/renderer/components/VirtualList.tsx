import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

export interface VirtualListProps<T> {
  items: readonly T[]
  getKey: (item: T, index: number) => string
  renderItem: (item: T, index: number) => ReactNode
  /** External scroll container. When omitted, VirtualList renders its own scroll wrapper. */
  scrollRef?: RefObject<HTMLElement | null>
  /** Fixed row height (px) enables an O(1) measurement-free fast path. */
  itemHeight?: number
  /** Estimated row height (px) for variable-height rows measured via ResizeObserver. */
  estimateHeight?: number
  /** Extra rows rendered above and below the viewport. */
  overscan?: number
  /** Lists with length <= threshold render directly with zero virtualization overhead. */
  threshold?: number
  /** Keys that should stay mounted even when outside the viewport (e.g. active anchor/receipt). */
  pinnedKeys?: ReadonlySet<string>
  /** Keep the trailing row mounted for accurate bottom-scroll height during streaming. */
  pinLast?: boolean
  /** Optional className on the wrapper element (or self-scrolling container). */
  className?: string
  /** Optional maxHeight (px) when VirtualList owns its own scroll container. */
  maxHeight?: number
}

const DEFAULT_OVERSCAN = 6
const DEFAULT_VARIABLE_THRESHOLD = 40
const DEFAULT_FIXED_THRESHOLD = 120

function resolveScrollElement(candidate: HTMLElement | null): HTMLElement | null {
  if (!candidate || typeof getComputedStyle !== 'function') return candidate
  let el: HTMLElement | null = candidate
  while (el && el !== document.body && el !== document.documentElement) {
    const oy = getComputedStyle(el).overflowY
    if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') return el
    el = el.parentElement
  }
  return candidate
}

function lowerBound(offsets: Float64Array, count: number, target: number): number {
  let lo = 0
  let hi = count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (offsets[mid + 1]! <= target) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function VirtualList<T>({
  items,
  getKey,
  renderItem,
  scrollRef,
  itemHeight,
  estimateHeight = 96,
  overscan = DEFAULT_OVERSCAN,
  threshold = itemHeight != null ? DEFAULT_FIXED_THRESHOLD : DEFAULT_VARIABLE_THRESHOLD,
  pinnedKeys,
  pinLast = false,
  className,
  maxHeight
}: VirtualListProps<T>) {
  const count = items.length
  const virtualized = count > threshold
  const ownScrollRef = useRef<HTMLDivElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const heightsRef = useRef(new Map<string, number>())
  const rowNodesRef = useRef(new Map<string, HTMLDivElement>())
  const observerRef = useRef<ResizeObserver | null>(null)
  const measureFrameRef = useRef(0)
  const scrollFrameRef = useRef(0)

  const [viewport, setViewport] = useState({ scrollTop: 0, height: 0, listTop: 0 })
  const [, setMeasureVersion] = useState(0)

  // Keep height cache bounded to active keys when the list resets or shrinks.
  useEffect(() => {
    if (!virtualized || heightsRef.current.size <= Math.max(count * 2, 256)) return
    const active = new Set<string>()
    for (let i = 0; i < count; i++) active.add(getKey(items[i]!, i))
    for (const key of heightsRef.current.keys()) {
      if (!active.has(key)) heightsRef.current.delete(key)
    }
  }, [virtualized, count, items, getKey])

  const readViewport = useCallback(() => {
    const scrollEl = scrollRef ? resolveScrollElement(scrollRef.current) : ownScrollRef.current
    if (!scrollEl) return
    let listTop = 0
    if (scrollRef && wrapperRef.current) {
      const scrollRect = scrollEl.getBoundingClientRect()
      const wrapperRect = wrapperRef.current.getBoundingClientRect()
      listTop = Math.max(0, wrapperRect.top - scrollRect.top + scrollEl.scrollTop)
    }
    const nextTop = scrollEl.scrollTop
    const nextHeight = scrollEl.clientHeight
    setViewport(prev =>
      Math.abs(prev.scrollTop - nextTop) < 1 &&
      Math.abs(prev.height - nextHeight) < 1 &&
      Math.abs(prev.listTop - listTop) < 1
        ? prev
        : { scrollTop: nextTop, height: nextHeight, listTop }
    )
  }, [scrollRef])

  useLayoutEffect(() => {
    if (!virtualized) return
    readViewport()
    const scrollEl = scrollRef ? resolveScrollElement(scrollRef.current) : ownScrollRef.current
    if (!scrollEl) return
    const onScroll = () => {
      if (scrollFrameRef.current) return
      scrollFrameRef.current = requestAnimationFrame(() => {
        scrollFrameRef.current = 0
        readViewport()
      })
    }
    scrollEl.addEventListener('scroll', onScroll, { passive: true })
    let resizeObserver: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(onScroll)
      resizeObserver.observe(scrollEl)
    }
    return () => {
      scrollEl.removeEventListener('scroll', onScroll)
      resizeObserver?.disconnect()
      if (scrollFrameRef.current) {
        cancelAnimationFrame(scrollFrameRef.current)
        scrollFrameRef.current = 0
      }
    }
  }, [virtualized, scrollRef, readViewport])

  // Single shared ResizeObserver for variable-height rows.
  useEffect(() => {
    if (!virtualized || itemHeight != null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      let changed = false
      for (const entry of entries) {
        const el = entry.target as HTMLElement
        const key = el.dataset.vkey
        if (!key) continue
        const h = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
        if (h > 0 && Math.abs((heightsRef.current.get(key) ?? 0) - h) >= 1) {
          heightsRef.current.set(key, h)
          changed = true
        }
      }
      if (changed && !measureFrameRef.current) {
        measureFrameRef.current = requestAnimationFrame(() => {
          measureFrameRef.current = 0
          setMeasureVersion(v => v + 1)
        })
      }
    })
    observerRef.current = observer
    for (const node of rowNodesRef.current.values()) observer.observe(node)
    return () => {
      observer.disconnect()
      observerRef.current = null
      if (measureFrameRef.current) {
        cancelAnimationFrame(measureFrameRef.current)
        measureFrameRef.current = 0
      }
    }
  }, [virtualized, itemHeight])

  const bindRow = useCallback((key: string, node: HTMLDivElement | null) => {
    const prev = rowNodesRef.current.get(key)
    if (prev && prev !== node) {
      observerRef.current?.unobserve(prev)
      rowNodesRef.current.delete(key)
    }
    if (node) {
      rowNodesRef.current.set(key, node)
      observerRef.current?.observe(node)
      const h = node.getBoundingClientRect().height
      if (h > 0 && Math.abs((heightsRef.current.get(key) ?? 0) - h) >= 1) {
        heightsRef.current.set(key, h)
      }
    }
  }, [])

  if (!virtualized) {
    const content = items.map((item, i) => (
      <div key={getKey(item, i)} style={{ display: 'contents' }}>
        {renderItem(item, i)}
      </div>
    ))
    if (!scrollRef && (className || maxHeight !== undefined)) {
      return <div className={className} style={maxHeight !== undefined ? { maxHeight, overflowY: 'auto' } : undefined}>{content}</div>
    }
    return className ? <div className={className}>{content}</div> : <>{content}</>
  }

  // Headless / zero-layout fallback (e.g. JSDOM tests): render a safe slice around the end.
  const effectiveHeight = viewport.height > 0 ? viewport.height : 800
  const relScrollTop = Math.max(0, viewport.scrollTop - viewport.listTop)

  let startIndex = 0
  let endIndex = count - 1
  let topSpacer = 0
  let bottomSpacer = 0

  if (itemHeight != null) {
    startIndex = Math.max(0, Math.floor(relScrollTop / itemHeight) - overscan)
    endIndex = Math.min(count - 1, Math.ceil((relScrollTop + effectiveHeight) / itemHeight) + overscan)
    topSpacer = startIndex * itemHeight
    bottomSpacer = Math.max(0, (count - 1 - endIndex) * itemHeight)
  } else {
    const offsets = new Float64Array(count + 1)
    const heights = heightsRef.current
    for (let i = 0; i < count; i++) {
      const h = heights.get(getKey(items[i]!, i)) ?? estimateHeight
      offsets[i + 1] = offsets[i]! + h
    }
    const total = offsets[count]!
    if (viewport.height <= 0 && pinLast) {
      startIndex = Math.max(0, count - Math.max(24, overscan * 3))
      endIndex = count - 1
    } else {
      startIndex = Math.max(0, lowerBound(offsets, count, relScrollTop) - overscan)
      endIndex = Math.min(count - 1, lowerBound(offsets, count, relScrollTop + effectiveHeight) + overscan)
    }
    topSpacer = offsets[startIndex]!
    bottomSpacer = Math.max(0, total - offsets[endIndex + 1]!)
  }

  const extraBefore: number[] = []
  const extraAfter: number[] = []
  if (pinnedKeys?.size) {
    for (let i = 0; i < startIndex; i++) {
      if (pinnedKeys.has(getKey(items[i]!, i))) extraBefore.push(i)
    }
    for (let i = endIndex + 1; i < count; i++) {
      if (pinnedKeys.has(getKey(items[i]!, i))) extraAfter.push(i)
    }
  }
  if (pinLast && endIndex < count - 1 && !extraAfter.includes(count - 1)) {
    extraAfter.push(count - 1)
  }

  const renderRow = (i: number) => {
    const key = getKey(items[i]!, i)
    if (itemHeight != null) {
      return <div key={key} style={{ height: itemHeight, boxSizing: 'border-box' }}>{renderItem(items[i]!, i)}</div>
    }
    return (
      <div key={key} data-vkey={key} ref={node => bindRow(key, node)}>
        {renderItem(items[i]!, i)}
      </div>
    )
  }

  const rows: ReactNode[] = []
  for (const i of extraBefore) rows.push(renderRow(i))
  if (topSpacer > 0) rows.push(<div key="__vtop" aria-hidden="true" style={{ height: topSpacer, flexShrink: 0 }} />)
  for (let i = startIndex; i <= endIndex; i++) rows.push(renderRow(i))
  if (bottomSpacer > 0) rows.push(<div key="__vbot" aria-hidden="true" style={{ height: bottomSpacer, flexShrink: 0 }} />)
  for (const i of extraAfter) rows.push(renderRow(i))

  if (scrollRef) {
    return <div ref={wrapperRef} className={className}>{rows}</div>
  }
  return (
    <div
      ref={ownScrollRef}
      className={className}
      style={{ overflowY: 'auto', ...(maxHeight !== undefined ? { maxHeight } : {}) }}
    >
      {rows}
    </div>
  )
}
