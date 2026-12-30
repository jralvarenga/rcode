import {
  type ClipboardEvent,
  type CompositionEvent,
  type FormEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type TextareaHTMLAttributes,
  useEffect,
  useMemo,
  useRef,
} from "react"

import { browserIsMac, getPage, reloadTab, touch } from "@/lib/browser/engine"
import { createInputQueue } from "@/lib/browser/input-queue"
import {
  heldModifiers,
  type Key,
  keyForHost,
  readKey,
} from "@/lib/browser/keys"
import type { BrowserPage, MouseButton, Point } from "@/lib/browser/page"
import type { BrowserTab } from "@/lib/browser/store"
import { showError } from "@/lib/errors"
import { hasModifier, isMac } from "@/lib/platform"

/** How close in time and place clicks count as a double one. */
const CLICK_MS = 500
const CLICK_SLOP = 5
const BUTTONS: MouseButton[] = ["left", "middle", "right"]
/** Editing keys that go to the page with ⌘ (Ctrl). The rest are rcode's. */
const EDITING = new Set(["a", "z", "y", "backspace", "delete", "home", "end"])
const MOVING = new Set(["arrowleft", "arrowright", "arrowup", "arrowdown"])

/** Puts the page's selection in the clipboard. */
async function copy(page: BrowserPage): Promise<void> {
  // Asked for within the key press, or the webview refuses.
  const text = page
    .selectedText()
    .then((selected) => new Blob([selected], { type: "text/plain" }))
  await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })])
}

/** Sends the person's mouse and keyboard to a tab's page. */
export function usePageInput(
  tab: BrowserTab,
  scale: number,
  onFocusAddress: () => void
): {
  pointer: HTMLAttributes<HTMLDivElement>
  keyboard: TextareaHTMLAttributes<HTMLTextAreaElement>
} {
  const { id } = tab
  const latest = useRef({ scale, onFocusAddress })
  useEffect(() => {
    latest.current = { scale, onFocusAddress }
  })

  return useMemo(() => {
    const push = createInputQueue((error) => {
      // A page that closed or went elsewhere meanwhile isn't a problem.
      console.warn("The page didn’t get an input:", error)
    })
    const send = (
      run: (page: BrowserPage) => Promise<unknown>,
      kind?: string
    ) => {
      push(async () => {
        const page = getPage(id)
        if (page && !page.state.dialog) await run(page)
      }, kind)
    }
    let held: MouseButton | undefined
    let click = { at: 0, x: 0, y: 0, count: 0 }
    let wheel = { x: 0, y: 0 }
    let finger:
      | { id: number; start: Point; last: Point; scrolling: boolean }
      | undefined
    let isComposing = false

    const place = (event: {
      clientX: number
      clientY: number
      currentTarget: Element
    }): Point => {
      const bounds = event.currentTarget.getBoundingClientRect()
      const { scale } = latest.current
      return {
        x: (event.clientX - bounds.left) / scale,
        y: (event.clientY - bounds.top) / scale,
      }
    }

    function scroll(
      point: Point,
      deltaX: number,
      deltaY: number,
      modifiers = [] as ReturnType<typeof heldModifiers>
    ): void {
      wheel.x += deltaX
      wheel.y += deltaY
      touch(id)
      send((page) => {
        const { x, y } = wheel
        wheel = { x: 0, y: 0 }
        return page.wheel(point, x, y, modifiers)
      }, "wheel")
    }

    function press(event: PointerEvent<HTMLDivElement>): void {
      if (event.button > 2) {
        send((page) => page.go(event.button === 3 ? -1 : 1))
        return
      }
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      touch(id)
      const point = place(event)
      if (event.pointerType === "touch") {
        if (event.isPrimary) {
          finger = {
            id: event.pointerId,
            start: point,
            last: point,
            scrolling: false,
          }
        }
        return
      }
      event.currentTarget.querySelector("textarea")?.focus()
      const isRight = isMac && event.button === 0 && event.ctrlKey
      const button = isRight ? "right" : (BUTTONS[event.button] ?? "left")
      const isAgain =
        event.timeStamp - click.at < CLICK_MS &&
        Math.hypot(point.x - click.x, point.y - click.y) < CLICK_SLOP
      click = {
        at: event.timeStamp,
        ...point,
        count: isAgain ? (click.count % 3) + 1 : 1,
      }
      held = button
      const options = {
        button,
        clickCount: click.count,
        modifiers: heldModifiers(event),
      }
      send((page) => page.mouse("down", point, options))
    }

    function move(event: PointerEvent<HTMLDivElement>): void {
      const point = place(event)
      if (event.pointerType === "touch") {
        if (finger?.id !== event.pointerId) return
        if (
          !finger.scrolling &&
          Math.hypot(point.x - finger.start.x, point.y - finger.start.y) <
            CLICK_SLOP
        )
          return
        finger.scrolling = true
        scroll(finger.start, finger.last.x - point.x, finger.last.y - point.y)
        finger.last = point
        return
      }
      const options = {
        button: held,
        isHeld: held !== undefined,
        modifiers: heldModifiers(event),
      }
      if (held) touch(id)
      send((page) => page.mouse("move", point, options), "move")
    }

    function release(event: PointerEvent<HTMLDivElement>): void {
      if (event.pointerType === "touch") {
        if (finger?.id !== event.pointerId) return
        const { scrolling } = finger
        finger = undefined
        if (scrolling || event.type === "pointercancel") return
        event.currentTarget.querySelector("textarea")?.focus()
        touch(id)
        const point = place(event)
        const options = { button: "left" as const, clickCount: 1 }
        send(async (page) => {
          await page.mouse("down", point, options)
          await page.mouse("up", point, options)
        })
        return
      }
      if (!held) return
      const button = held
      held = undefined
      const point = place(event)
      const options = {
        button,
        clickCount: click.count,
        modifiers: heldModifiers(event),
      }
      send((page) => page.mouse("up", point, options))
    }

    function hostKey(key: Key, event: KeyboardEvent<HTMLTextAreaElement>) {
      const hostIsMac = browserIsMac()
      return {
        ...keyForHost(
          { ...key, code: event.code || key.code },
          heldModifiers(event),
          isMac,
          hostIsMac
        ),
        hostIsMac,
      }
    }

    function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
      const { nativeEvent } = event
      // The input method has it.
      if (nativeEvent.isComposing || nativeEvent.keyCode === 229) return
      const name = event.key.toLowerCase()
      const take = () => {
        event.preventDefault()
        event.stopPropagation()
        touch(id)
      }
      if (event.ctrlKey && name === "tab") return
      if (hasModifier(event)) {
        const isPlain = !event.altKey && !event.shiftKey
        if (isPlain && name === "r") {
          take()
          reloadTab(id).catch((error: unknown) =>
            showError(error, "Couldn’t reload the page")
          )
          return
        }
        if (isPlain && name === "l") {
          take()
          latest.current.onFocusAddress()
          return
        }
        if (isPlain && (name === "[" || name === "]")) {
          take()
          send((page) => page.go(name === "[" ? -1 : 1))
          return
        }
        if (isPlain && (name === "c" || name === "x")) {
          const page = getPage(id)
          if (!page) return
          take()
          const copied = copy(page)
          copied.catch((error: unknown) => showError(error, "Couldn’t copy"))
          const key = readKey(name)
          const pressed = key && hostKey(key, event)
          // Cutting waits, or there would be nothing left to copy.
          send(async (page) => {
            await copied
            if (pressed && name === "x") {
              await page.key(
                "down",
                pressed.key,
                pressed.modifiers,
                pressed.hostIsMac
              )
              await page.key(
                "up",
                pressed.key,
                pressed.modifiers,
                pressed.hostIsMac
              )
            }
          })
          return
        }
        // Pasting comes as its own event, and ⌘⌥← and ⌘⌥→ change tabs.
        const isEditing =
          EDITING.has(name) || (MOVING.has(name) && !event.altKey)
        if (!isEditing) return
      }
      const key = readKey(event.key)
      if (!key) return
      take()
      const { key: pressed, modifiers, hostIsMac } = hostKey(key, event)
      const { repeat } = event
      send((page) => page.key("down", pressed, modifiers, hostIsMac, repeat))
      // macOS never says ⌘ shortcuts were released.
      if (event.metaKey && name !== "meta") {
        send((page) => page.key("up", pressed, modifiers, hostIsMac))
      }
    }

    function onKeyUp(event: KeyboardEvent<HTMLTextAreaElement>): void {
      const key = readKey(event.key)
      if (!key || event.nativeEvent.isComposing || event.metaKey) return
      event.stopPropagation()
      const { key: released, modifiers, hostIsMac } = hostKey(key, event)
      send((page) => page.key("up", released, modifiers, hostIsMac))
    }

    return {
      pointer: {
        onPointerDown: press,
        onPointerMove: move,
        onPointerUp: release,
        onPointerCancel: release,
        onContextMenu: (event) => {
          event.preventDefault()
          event.stopPropagation()
        },
        onWheel: (event) => {
          const lines = event.deltaMode === 1 ? 16 : 1
          scroll(
            place(event),
            event.deltaX * lines,
            event.deltaY * lines,
            heldModifiers(event)
          )
        },
      },
      keyboard: {
        onKeyDown,
        onKeyUp,
        onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => {
          event.preventDefault()
          event.stopPropagation()
          touch(id)
          const text = event.clipboardData.getData("text/plain")
          if (text) send((page) => page.insertText(text))
        },
        onCompositionStart: () => {
          isComposing = true
        },
        onCompositionUpdate: (event: CompositionEvent<HTMLTextAreaElement>) => {
          touch(id)
          const { data } = event
          send((page) => page.compose(data))
        },
        onCompositionEnd: (event: CompositionEvent<HTMLTextAreaElement>) => {
          isComposing = false
          event.currentTarget.value = ""
          const { data } = event
          send((page) => (data ? page.insertText(data) : page.compose("")))
        },
        // What comes without a key: the emoji picker and dictation.
        onInput: (event: FormEvent<HTMLTextAreaElement>) => {
          const field = event.currentTarget
          if (isComposing || !field.value) return
          const text = field.value
          field.value = ""
          touch(id)
          send((page) => page.insertText(text))
        },
      },
    }
  }, [id])
}
