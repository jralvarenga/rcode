import { Button } from "@repo/ui/components/button"
import { Textarea } from "@repo/ui/components/textarea"
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react"

import { morphTiming, prefersReducedMotion } from "@/lib/chat/motion"

interface Props {
  text: string
  /** The size of the bubble it takes the place of, to grow out of it. */
  from: { width: number; height: number } | undefined
  /** Whether it can be sent without any text, for its files or its mode. */
  allowsEmpty: boolean
  /** Whether the agent works, so what it's doing can't be replaced. */
  isBusy: boolean
  onSend: (text: string) => void
  onCancel: () => void
}

/**
 * Edits a sent message where it is. Sending replaces it and what came after,
 * which can't be undone, so it says so.
 */
export function MessageEditor({
  text,
  from,
  allowsEmpty,
  isBusy,
  onSend,
  onCancel,
}: Props) {
  const [draft, setDraft] = useState(text)
  const boxRef = useRef<HTMLDivElement>(null)
  const canSend = !isBusy && (allowsEmpty || Boolean(draft.trim()))

  // Only what shows of it grows, so the messages below don't reflow with it.
  // The text glides from where it was in the bubble, and the rest fades in.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box || !from || prefersReducedMotion()) return
    const { width, height } = box.getBoundingClientRect()
    const below = Math.max(height - from.height, 0)
    const beside = Math.max(width - from.width, 0)
    const [input, footer] = box.children
    const running = [
      box.animate(
        [
          { clipPath: `inset(0 0 ${below}px ${beside}px round 16px)` },
          { clipPath: "inset(0 0 0 0 round 16px)" },
        ],
        morphTiming
      ),
      input?.animate(
        [{ transform: `translateX(${beside}px)` }, { transform: "none" }],
        morphTiming
      ),
      footer?.animate([{ opacity: 0 }, { opacity: 1 }], morphTiming),
    ]
    return () => {
      for (const animation of running) animation?.cancel()
    }
  }, [from])

  function send(): void {
    if (canSend) onSend(draft.trim())
  }

  /** Sends with Enter and cancels with Escape, like a waiting follow-up. */
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  }

  return (
    <div
      className="flex w-full flex-col rounded-2xl border border-ring/40 bg-muted"
      ref={boxRef}
    >
      <Textarea
        aria-label="Edit message"
        autoFocus
        className="max-h-80 min-h-0 scroll-fade resize-none border-0 bg-transparent px-3.5 py-2 leading-relaxed shadow-none focus-visible:ring-0 md:text-sm dark:bg-transparent"
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => {
          const end = event.currentTarget.value.length
          event.currentTarget.setSelectionRange(end, end)
        }}
        onKeyDown={handleKeyDown}
        value={draft}
      />
      <div className="flex items-center justify-end gap-1 p-1.5 pt-0">
        <span className="mr-auto pl-2 text-xs text-muted-foreground">
          {isBusy
            ? "You can send it when the agent finishes"
            : "Replaces everything below. Changed files stay."}
        </span>
        <Button onClick={onCancel} size="xs" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!canSend} onClick={send} size="xs">
          Send
        </Button>
      </div>
    </div>
  )
}
