import { type RefObject, useCallback, useEffect, useRef, useState } from "react"

import type { InboxSectionId } from "@/lib/pull-requests/inbox"

/** How far down the page a section counts as the one being read. */
const READING_LINE = 72

/** Longer than a card takes to open, which is what makes room below it. */
const OPENED_MS = 280

/**
 * Follows which section is at the top of a scroller, and scrolls to one. One
 * near the end can't get to the top, so the section chosen stays the active
 * one until the person scrolls.
 */
export function useSectionInView(
  scroller: RefObject<HTMLElement | null>,
  isReady: boolean
): {
  active: InboxSectionId | undefined
  goTo: (id: InboxSectionId) => void
} {
  const [active, setActive] = useState<InboxSectionId>()
  const isChosen = useRef(false)

  useEffect(() => {
    const element = scroller.current
    if (!element || !isReady) return
    const follow = () => {
      if (isChosen.current) return
      const line = element.getBoundingClientRect().top + READING_LINE
      const sections = [
        ...element.querySelectorAll<HTMLElement>("[data-section]"),
      ]
      const passed = sections.filter(
        (section) => section.getBoundingClientRect().top <= line
      )
      const current = passed.at(-1) ?? sections[0]
      setActive(current?.dataset.section as InboxSectionId | undefined)
    }
    const release = () => {
      isChosen.current = false
    }
    follow()
    element.addEventListener("scroll", follow, { passive: true })
    element.addEventListener("wheel", release, { passive: true })
    window.addEventListener("keydown", release)
    return () => {
      element.removeEventListener("scroll", follow)
      element.removeEventListener("wheel", release)
      window.removeEventListener("keydown", release)
    }
  }, [scroller, isReady])

  const goTo = useCallback(
    (id: InboxSectionId) => {
      isChosen.current = true
      setActive(id)
      const isReduced = matchMedia("(prefers-reduced-motion: reduce)").matches
      const scroll = () =>
        scroller.current
          ?.querySelector(`[data-section="${id}"]`)
          ?.scrollIntoView({
            block: "start",
            behavior: isReduced ? "auto" : "smooth",
          })
      scroll()
      // Again once it's open, unless the person scrolled away meanwhile.
      setTimeout(() => {
        if (isChosen.current) scroll()
      }, OPENED_MS)
    },
    [scroller]
  )

  return { active, goTo }
}
