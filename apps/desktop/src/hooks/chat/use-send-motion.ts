import { type RefObject, useLayoutEffect, useRef } from "react"

import {
  currentOffset,
  prefersReducedMotion,
  sendTiming,
  slideIn,
} from "@/lib/chat/motion"

interface Options {
  /** How many messages the thread shows. */
  count: number
  /** The top of the draft in the viewport when it was sent. */
  originRef: RefObject<number>
}

type SendMotion = {
  scrollerRef: RefObject<HTMLDivElement | null>
  listRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
}

/**
 * Animates sent messages: the new one leaves the composer from where it was
 * typed, while the ones above move up to make room. Sending again halfway
 * continues from wherever everything is.
 *
 * Mark the message with `data-sent` and its reply with `data-reply`.
 */
export function useSendMotion({ count, originRef }: Options): SendMotion {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const shownCount = useRef(0)

  /** Remembers the position, which the browser may clamp on the next layout. */
  function onScroll(): void {
    scrollTop.current = scrollerRef.current?.scrollTop ?? 0
  }

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const list = listRef.current
    if (!scroller || !list || count <= shownCount.current) return
    shownCount.current = count

    const before = scrollTop.current
    scroller.scrollTop = scroller.scrollHeight
    scrollTop.current = scroller.scrollTop
    if (prefersReducedMotion()) return

    // Coming from far up, only the last screenful is worth showing.
    const listOffset = Math.min(
      scroller.scrollTop - before + currentOffset(list),
      scroller.clientHeight
    )
    for (const animation of list.getAnimations()) animation.cancel()

    const sent = list.querySelector<HTMLElement>(
      "[data-sent]:nth-last-child(2)"
    )
    const reply = list.querySelector<HTMLElement>("[data-reply]:last-child")
    if (sent) {
      const top = sent.getBoundingClientRect().top + listOffset
      slideIn(sent, Math.max(originRef.current - top, 0))
      sent.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 160,
        easing: "ease-out",
      })
    }
    reply?.animate(
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "none" },
      ],
      { ...sendTiming, delay: 180, fill: "backwards" }
    )
    slideIn(list, listOffset)
  }, [count, originRef])

  return { scrollerRef, listRef, onScroll }
}
