import { Button } from "@repo/ui/components/button"
import { Kbd } from "@repo/ui/components/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Textarea } from "@repo/ui/components/textarea"
import { cn } from "@repo/ui/lib/utils"
import { type PointerEvent, useEffect, useRef, useState } from "react"

import { areaOf, type Picked, writeComment } from "@/lib/browser/comment"
import { getPage, touch } from "@/lib/browser/engine"
import { createInputQueue } from "@/lib/browser/input-queue"
import type { Point, Rect } from "@/lib/browser/page"
import { trimPicture } from "@/lib/browser/picture"
import { attachPicture } from "@/lib/browser/save"
import type { PointedElement } from "@/lib/browser/scripts"
import type { BrowserTab } from "@/lib/browser/store"
import type { Size } from "@/lib/browser/viewport"
import { changeDraft } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { hasModifier, modifierKey } from "@/lib/platform"
import { addPrompt } from "@/lib/pull-requests/chats"

/** Moving less than this with the button down is still a click. */
const DRAG_SLOP = 6

interface Props {
  tab: BrowserTab
  size: Size
  scale: number
  onDone: () => void
}

const keyOf = ({ selector, rect }: PointedElement) =>
  `${selector}:${rect.x}:${rect.y}`

function between(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}

/**
 * Lies over the page to comment on it: a click picks what is under the
 * pointer, Shift-click adds more, and dragging picks an area. The comment and
 * a picture go to the message being written in the tab's chat, unsent.
 */
export function PickOverlay({ tab, size, scale, onDone }: Props) {
  const { id, chatId, url, title } = tab
  const [hovered, setHovered] = useState<PointedElement>()
  const [picked, setPicked] = useState<Picked>({ elements: [] })
  const [isWriting, setWriting] = useState(false)
  const [comment, setComment] = useState("")
  const [isSaving, setSaving] = useState(false)
  const [drag, setDrag] = useState<{ from: Point; to: Point }>()
  const field = useRef<HTMLTextAreaElement>(null)
  const [push] = useState(() => createInputQueue(() => undefined))
  const isDragging =
    drag !== undefined &&
    Math.hypot(drag.to.x - drag.from.x, drag.to.y - drag.from.y) * scale >
      DRAG_SLOP

  useEffect(() => {
    if (isWriting) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      onDone()
    }
    window.addEventListener("keydown", cancel, true)
    return () => window.removeEventListener("keydown", cancel, true)
  }, [isWriting, onDone])

  const place = (event: PointerEvent<HTMLButtonElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const inside = (value: number, max: number) =>
      Math.min(Math.max(value / scale, 0), max)
    return {
      x: inside(event.clientX - bounds.left, size.width),
      y: inside(event.clientY - bounds.top, size.height),
    }
  }

  function look(point: Point): void {
    push(async () => setHovered(await getPage(id)?.pointAt(point)), "look")
  }

  async function pick(point: Point, isAdding: boolean): Promise<void> {
    const element = await getPage(id)?.pointAt(point)
    if (!element) return
    setPicked(({ elements }) => {
      if (!isAdding) return { elements: [element] }
      const others = elements.filter((one) => keyOf(one) !== keyOf(element))
      return {
        // A second Shift-click takes it back.
        elements:
          others.length < elements.length ? others : [...elements, element],
      }
    })
    if (!isAdding) setWriting(true)
  }

  async function save(): Promise<void> {
    if (!comment.trim() || isSaving) return
    setSaving(true)
    try {
      const page = getPage(id)
      const area = areaOf(picked, size)
      if (page && area) {
        attachPicture(
          chatId,
          await trimPicture(await page.capture("png"), {
            area,
            type: "image/png",
          }),
          "browser-comment.png"
        )
      }
      const written = useChatStore.getState().drafts[chatId]?.text ?? ""
      changeDraft(chatId, {
        text: addPrompt(
          written,
          writeComment(comment, picked, { url, title }),
          []
        ),
      })
      onDone()
    } catch (error) {
      showError(error, "Couldn’t add your comment")
      setSaving(false)
    }
  }

  const { elements, region } = picked
  const area = areaOf(picked, size)
  const box = (rect: Rect) => ({
    left: rect.x * scale,
    top: rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  })
  const outline =
    "pointer-events-none absolute rounded-sm border-2 border-primary bg-primary/10"

  return (
    <div className="absolute inset-0 z-10">
      <button
        aria-label="Pick what to comment on"
        className="absolute inset-0 size-full cursor-crosshair touch-none outline-none"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          touch(id)
          const from = place(event)
          setWriting(false)
          setDrag({ from, to: from })
        }}
        onPointerLeave={() => setHovered(undefined)}
        onPointerMove={(event) => {
          const point = place(event)
          if (drag) setDrag({ from: drag.from, to: point })
          else if (!isWriting) look(point)
        }}
        onPointerUp={(event) => {
          if (!drag) return
          setDrag(undefined)
          if (isDragging) {
            setPicked({ elements: [], region: between(drag.from, drag.to) })
            setHovered(undefined)
            setWriting(true)
          } else {
            pick(place(event), event.shiftKey).catch((error: unknown) =>
              showError(error, "Couldn’t pick that")
            )
          }
        }}
        type="button"
      />
      {hovered && !isWriting && !drag && (
        <div className={outline} style={box(hovered.rect)}>
          <span
            className={cn(
              "absolute left-0 max-w-60 truncate rounded-sm bg-primary px-1.5 font-mono text-xs leading-5 text-primary-foreground",
              hovered.rect.y * scale > 24 ? "bottom-full mb-1" : "top-1"
            )}
          >
            {hovered.components[0] ?? hovered.tag}
          </span>
        </div>
      )}
      {elements.map((element) => (
        <div
          className={outline}
          key={keyOf(element)}
          style={box(element.rect)}
        />
      ))}
      {(region || (isDragging && drag)) && (
        <div
          className={outline}
          style={box(
            isDragging && drag ? between(drag.from, drag.to) : (region as Rect)
          )}
        />
      )}
      {!isWriting && (
        <div className="absolute inset-x-0 bottom-3 flex justify-center">
          <div className="flex items-center gap-2 rounded-full border bg-popover py-1 pr-1 pl-3 text-xs text-popover-foreground shadow-lg">
            {elements.length > 0 ? (
              <>
                {elements.length} picked
                <Button onClick={() => setWriting(true)} size="xs">
                  Comment
                </Button>
              </>
            ) : (
              <span className="pr-2 text-muted-foreground">
                Click an element or drag an area. Shift-click picks several.{" "}
                <Kbd>Esc</Kbd>
              </span>
            )}
          </div>
        </div>
      )}
      <Popover
        onOpenChange={(open) => {
          if (open) return
          setWriting(false)
          setPicked({ elements: [] })
        }}
        open={isWriting && area !== undefined}
      >
        <PopoverTrigger
          aria-hidden="true"
          className="pointer-events-none absolute opacity-0"
          style={area && box(area)}
          tabIndex={-1}
        />
        <PopoverContent
          className="w-80 gap-2 p-3"
          initialFocus={() => field.current}
        >
          <PopoverTitle className="truncate text-xs font-normal text-muted-foreground">
            {region
              ? "This area"
              : elements
                  .map(({ components, tag }) => components[0] ?? tag)
                  .join(", ")}
          </PopoverTitle>
          <Textarea
            aria-label="Comment"
            className="max-h-40 min-h-16"
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key !== "Enter") return
              if (event.shiftKey && !hasModifier(event)) return
              event.preventDefault()
              void save()
            }}
            placeholder="What should change here?"
            ref={field}
            value={comment}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Goes to the chat’s message, unsent
            </span>
            <Button
              disabled={!comment.trim() || isSaving}
              onClick={() => void save()}
              size="sm"
              title={`${modifierKey}↵`}
            >
              Add
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
