import {
  type RefCallback,
  type UIEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

export interface UseVirtualListOptions {
  count: number
  rowHeight: number
  overscan?: number
  fallbackHeight?: number
  resetKey?: string
}

export interface UseVirtualListResult {
  containerRef: RefCallback<HTMLDivElement>
  totalHeight: number
  startIndex: number
  endIndex: number
  offsetY: number
  onScroll: (event: UIEvent<HTMLDivElement>) => void
  scrollToIndex: (index: number) => void
}

/** Window-virtualizes a fixed-height scrollable list for thousands of items. */
export function useVirtualList({
  count,
  rowHeight,
  overscan = 6,
  fallbackHeight = 256,
  resetKey,
}: UseVirtualListOptions): UseVirtualListResult {
  const container = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(fallbackHeight)

  const containerRef = useCallback<RefCallback<HTMLDivElement>>((node) => {
    if (!node) return
    container.current = node

    /** Syncs the measured container height when the popover resizes. */
    function measure(): void {
      const next = container.current?.clientHeight ?? 0
      if (next > 0) setViewportHeight(next)
    }

    measure()
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(node)
    return () => {
      observer?.disconnect()
      container.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (resetKey === undefined) return
    const node = container.current
    if (node) node.scrollTop = 0
    setScrollTop(0)
  }, [resetKey])

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop)
  }, [])

  const scrollToIndex = useCallback(
    (index: number) => {
      const node = container.current
      if (!node || count === 0) return
      const clamped = Math.max(0, Math.min(count - 1, index))
      const top = clamped * rowHeight
      const bottom = top + rowHeight
      const paddingTop = Number.parseFloat(getComputedStyle(node).paddingTop)
      const viewTop = node.scrollTop
      const viewBottom = viewTop + node.clientHeight - paddingTop * 2

      if (top < viewTop) {
        node.scrollTop = top
        setScrollTop(top)
      } else if (bottom > viewBottom) {
        const nextTop = Math.max(
          0,
          bottom - (node.clientHeight - paddingTop * 2)
        )
        node.scrollTop = nextTop
        setScrollTop(nextTop)
      }
    },
    [count, rowHeight]
  )

  const effectiveHeight = viewportHeight > 0 ? viewportHeight : fallbackHeight
  const totalHeight = count * rowHeight
  const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
  const visibleCount = Math.ceil(effectiveHeight / rowHeight) + overscan * 2
  const endIndex = Math.min(count, startIndex + visibleCount)
  const offsetY = startIndex * rowHeight

  return {
    containerRef,
    totalHeight,
    startIndex,
    endIndex,
    offsetY,
    onScroll,
    scrollToIndex,
  }
}
