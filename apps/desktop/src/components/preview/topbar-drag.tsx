import { cn } from "@repo/ui/lib/utils"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

/** Moving less than this with the button down is still a click. */
const DRAG_SLOP = 6

interface Props {
  /** What is dragged, under the pointer. */
  icon: ReactNode
  label: string
  /** It was dropped on the topbar. */
  onDrop: () => void
  onStart?: () => void
  /** Where the pointer is, to move it among its own. */
  onMove?: (point: { x: number; y: number }) => void
  children: ReactNode
}

function topbarBounds(): DOMRect | undefined {
  return document.querySelector("[data-topbar]")?.getBoundingClientRect()
}

function isInside({ x, y }: { x: number; y: number }, bounds?: DOMRect) {
  return (
    bounds !== undefined &&
    x >= bounds.left &&
    x <= bounds.right &&
    y >= bounds.top &&
    y <= bounds.bottom
  )
}

/**
 * Lets what a chat's panel shows be dragged to the topbar, to open in a tab.
 * What is dragged follows the pointer over everything, since the panel would
 * cut it off.
 */
export function TopbarDrag({
  icon,
  label,
  onDrop,
  onStart,
  onMove,
  children,
}: Props) {
  const [press, setPress] = useState<{ x: number; y: number; id: number }>()
  const [point, setPoint] = useState<{ x: number; y: number }>()
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef({ onDrop, onStart, onMove })
  latest.current = { onDrop, onStart, onMove }

  useEffect(() => {
    const node = root.current
    if (!node) return
    const start = ({ button, clientX, clientY, pointerId }: PointerEvent) => {
      if (button === 0) setPress({ x: clientX, y: clientY, id: pointerId })
    }
    // The browser's own dragging, of an icon or a text.
    const refuse = (event: Event) => event.preventDefault()
    node.addEventListener("pointerdown", start)
    node.addEventListener("dragstart", refuse)
    return () => {
      node.removeEventListener("pointerdown", start)
      node.removeEventListener("dragstart", refuse)
    }
  }, [])

  useEffect(() => {
    if (!press) return
    let isDragging = false
    const end = () => {
      setPress(undefined)
      setPoint(undefined)
    }
    const move = (event: PointerEvent) => {
      if (event.pointerId !== press.id) return
      const { clientX: x, clientY: y } = event
      if (!isDragging) {
        if (Math.hypot(x - press.x, y - press.y) < DRAG_SLOP) return
        isDragging = true
        latest.current.onStart?.()
      }
      setPoint({ x, y })
      latest.current.onMove?.({ x, y })
    }
    const drop = (event: PointerEvent) => {
      if (event.pointerId !== press.id) return
      end()
      const { clientX: x, clientY: y } = event
      if (isDragging && isInside({ x, y }, topbarBounds())) {
        latest.current.onDrop()
      }
    }
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !isDragging) return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", drop)
    window.addEventListener("pointercancel", end)
    window.addEventListener("blur", end)
    window.addEventListener("keydown", cancel, true)
    return () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", drop)
      window.removeEventListener("pointercancel", end)
      window.removeEventListener("blur", end)
      window.removeEventListener("keydown", cancel, true)
    }
  }, [press])

  const topbar = point && topbarBounds()
  const isOver = point !== undefined && isInside(point, topbar)

  return (
    <div className="contents" ref={root}>
      {children}
      {point &&
        createPortal(
          // Over the whole window, so nothing under it takes the pointer.
          <div
            aria-hidden="true"
            className="fixed inset-0 z-50 cursor-grabbing"
          >
            {topbar && (
              <div
                className={cn(
                  "absolute rounded-lg border border-dashed transition-colors duration-150 motion-reduce:transition-none",
                  isOver ? "border-ring bg-ring/20" : "border-ring/50"
                )}
                style={{
                  left: topbar.left + 4,
                  top: topbar.top + 4,
                  width: topbar.width - 8,
                  height: topbar.height - 8,
                }}
              />
            )}
            <div
              className="absolute flex h-7 max-w-56 items-center gap-1.5 rounded-lg border bg-popover px-2 text-xs text-popover-foreground shadow-lg"
              style={{ left: point.x + 8, top: point.y + 8 }}
            >
              {icon}
              <span className="truncate">
                {isOver ? "Open in a tab" : label}
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}
