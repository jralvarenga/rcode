import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useRef,
  useState,
} from "react"

import {
  clampSidebarWidth,
  loadSidebarWidth,
  saveSidebarWidth,
  sidebarWidth,
} from "@/lib/sidebar-width"

const KEY_STEP = 8

export interface SidebarResizeHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onPointerMove: (event: PointerEvent<HTMLElement>) => void
  onLostPointerCapture: () => void
  onDoubleClick: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

interface SidebarResize {
  width: number
  handlers: SidebarResizeHandlers
}

/**
 * The sidebar's width, and what its resize handle does: drag, arrow keys,
 * Home and End, and a double-click for the default. While dragging, the width
 * is set on `layoutRef` directly, so the window doesn't render on every move.
 */
export function useSidebarResize(
  layoutRef: RefObject<HTMLElement | null>
): SidebarResize {
  const [width, setWidth] = useState(loadSidebarWidth)
  // `offset` is how far from the edge the handle was grabbed.
  const drag = useRef<{ offset: number; width: number } | null>(null)

  function commit(next: number) {
    const clamped = clampSidebarWidth(next)
    setWidth(clamped)
    saveSidebarWidth(clamped)
  }

  return {
    width,
    handlers: {
      onPointerDown(event) {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { offset: event.clientX - width, width }
        layoutRef.current?.setAttribute("data-resizing", "")
      },
      onPointerMove(event) {
        if (!drag.current) return
        const next = clampSidebarWidth(event.clientX - drag.current.offset)
        drag.current.width = next
        layoutRef.current?.style.setProperty("--sidebar-width", `${next}px`)
      },
      // Also runs when the system cancels the drag.
      onLostPointerCapture() {
        if (!drag.current) return
        commit(drag.current.width)
        drag.current = null
        layoutRef.current?.removeAttribute("data-resizing")
      },
      onDoubleClick() {
        commit(sidebarWidth.default)
      },
      onKeyDown(event) {
        const next = {
          ArrowLeft: width - KEY_STEP,
          ArrowRight: width + KEY_STEP,
          Home: sidebarWidth.min,
          End: sidebarWidth.max,
        }[event.key]
        if (next === undefined || event.metaKey || event.ctrlKey) return
        event.preventDefault()
        commit(next)
      },
    },
  }
}
