import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useRef,
  useState,
} from "react"

const KEY_STEP = 16

interface PanelSize {
  /** Where the width is kept on this computer. */
  storageKey: string
  min: number
  default: number
  max: number
}

/**
 * The width of a panel inside a page, and what the handle on its right edge
 * does: drag, arrow keys, and a double-click for the default. The width is in
 * `--panel-width` on `ref`, set there directly while dragging so the page
 * doesn't render on every move.
 */
export function usePanelResize(
  ref: RefObject<HTMLElement | null>,
  size: PanelSize
) {
  const clamp = (width: number) =>
    Math.round(Math.min(size.max, Math.max(size.min, width)))
  const [width, setWidth] = useState(() => {
    const saved = Number.parseFloat(localStorage.getItem(size.storageKey) ?? "")
    return Number.isFinite(saved) ? clamp(saved) : size.default
  })
  const drag = useRef<{ offset: number; width: number } | null>(null)

  function commit(next: number): void {
    const clamped = clamp(next)
    setWidth(clamped)
    localStorage.setItem(size.storageKey, String(clamped))
  }

  return {
    width,
    handleProps: {
      "aria-valuemin": size.min,
      "aria-valuemax": size.max,
      "aria-valuenow": width,
      tabIndex: 0,
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { offset: event.clientX - width, width }
        ref.current?.setAttribute("data-resizing", "")
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        if (!drag.current) return
        drag.current.width = clamp(event.clientX - drag.current.offset)
        ref.current?.style.setProperty(
          "--panel-width",
          `${drag.current.width}px`
        )
      },
      // Also runs when the system cancels the drag.
      onLostPointerCapture() {
        if (!drag.current) return
        ref.current?.removeAttribute("data-resizing")
        commit(drag.current.width)
        drag.current = null
      },
      onDoubleClick: () => commit(size.default),
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key]
        if (step === undefined || event.metaKey || event.ctrlKey) return
        event.preventDefault()
        commit(width + step)
      },
    },
  }
}
