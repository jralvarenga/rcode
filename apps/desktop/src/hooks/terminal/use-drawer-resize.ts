import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react"

import {
  clampDrawerHeight,
  drawerHeight,
  maxDrawerHeight,
} from "@/lib/terminal/height"
import { setDrawerHeight, useTerminalStore } from "@/lib/terminal/store"

const KEY_STEP = 16

/**
 * The drawer's height, and what its top edge does: drag, arrow keys, and a
 * double-click for the default. It's kept when the drag ends.
 */
export function useDrawerResize() {
  const saved = useTerminalStore((state) => state.height)
  const [windowHeight, setWindowHeight] = useState(window.innerHeight)
  const [dragged, setDragged] = useState<number>()
  // `edge` is the pointer's place plus the height, which stays the same.
  // `height` is the latest, since the drag can end before it's drawn.
  const drag = useRef<
    { pointerId: number; edge: number; height: number } | undefined
  >(undefined)
  const height = clampDrawerHeight(dragged ?? saved, windowHeight)

  useEffect(() => {
    const onResize = () => setWindowHeight(window.innerHeight)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  const commit = (next: number) =>
    setDrawerHeight(clampDrawerHeight(next, windowHeight))

  return {
    height,
    max: maxDrawerHeight(windowHeight),
    isDragging: dragged !== undefined,
    handlers: {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (event.button !== 0 || drag.current) return
        // The cursor stays in the terminal.
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = {
          pointerId: event.pointerId,
          edge: event.clientY + height,
          height,
        }
        setDragged(height)
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        if (drag.current?.pointerId !== event.pointerId) return
        drag.current.height = drag.current.edge - event.clientY
        setDragged(drag.current.height)
      },
      // Also runs when the system cancels the drag.
      onLostPointerCapture(event: PointerEvent<HTMLElement>) {
        if (drag.current?.pointerId !== event.pointerId) return
        const { height: last } = drag.current
        drag.current = undefined
        setDragged(undefined)
        commit(last)
      },
      onDoubleClick: () => commit(drawerHeight.default),
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        const next = {
          ArrowUp: height + KEY_STEP,
          ArrowDown: height - KEY_STEP,
          Home: drawerHeight.min,
          End: maxDrawerHeight(windowHeight),
        }[event.key]
        if (next === undefined || event.metaKey || event.ctrlKey) return
        event.preventDefault()
        commit(next)
      },
    },
  }
}
