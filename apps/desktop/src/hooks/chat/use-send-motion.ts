import { type RefObject, useLayoutEffect, useRef } from "react"

import { prefersReducedMotion, slideIn } from "@/lib/chat/motion"

interface Options {
  /** Changes with every message sent. */
  lastId: string | undefined
  /** Whether that message was just sent, instead of being there already. */
  isNew: boolean
  /**
   * The top of the draft in the viewport when it was sent. Missing for a
   * message that wasn't just typed, such as a retry.
   */
  originRef: RefObject<number | undefined>
}

type SendMotion = {
  contentRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
}

/**
 * Animates sent messages: the new one leaves the composer from where it was
 * typed, while the ones above move up to make room.
 *
 * The scroller measures its rows to place them, so only what is inside each
 * row moves. Mark a message with its id in `data-sent`.
 */
export function useSendMotion({
  lastId,
  isNew,
  originRef,
}: Options): SendMotion {
  const contentRef = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const animated = useRef(new Set<string>())

  /** Remembers the position, which the scroller changes for a new message. */
  function onScroll(): void {
    scrollTop.current = contentRef.current?.parentElement?.scrollTop ?? 0
  }

  useLayoutEffect(() => {
    if (!lastId || animated.current.has(lastId)) return
    animated.current.add(lastId)
    const origin = originRef.current
    originRef.current = undefined
    if (!isNew || prefersReducedMotion()) return
    const before = scrollTop.current

    // The scroller settles right after this commit, still before the paint.
    queueMicrotask(() => {
      const content = contentRef.current
      const viewport = content?.parentElement
      if (!content || !viewport) return
      const rows = [...content.children] as HTMLElement[]
      const sentIndex = rows.findLastIndex((row) =>
        row.querySelector(`[data-sent="${lastId}"]`)
      )
      const sent = rows[sentIndex]?.firstElementChild
      if (!(sent instanceof HTMLElement)) return

      // Coming from far up, only the last screenful is worth showing.
      const shift = Math.min(viewport.scrollTop - before, viewport.clientHeight)
      const top = viewport.getBoundingClientRect().top
      for (const row of rows.slice(0, sentIndex)) {
        const inner = row.firstElementChild
        if (
          inner instanceof HTMLElement &&
          row.getBoundingClientRect().bottom + shift > top
        ) {
          slideIn(inner, shift)
        }
      }

      if (origin !== undefined) {
        slideIn(sent, Math.max(origin - sent.getBoundingClientRect().top, 0))
      }
      sent.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 160,
        easing: "ease-out",
      })
    })
  }, [lastId, isNew, originRef])

  return { contentRef, onScroll }
}
