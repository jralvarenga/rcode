import { type RefObject, useLayoutEffect, useRef, useState } from "react"

import type { ComposerMetrics } from "@/lib/chat/composer-entry"
import {
  COMPACT_END_GAP,
  COMPACT_START_INSET,
  morph,
  readFont,
  readMetrics,
  STACKED_PADDING_X,
  staysCompact,
} from "@/lib/chat/composer-shape"
import { morphTiming, prefersReducedMotion } from "@/lib/chat/motion"

interface ComposerShape {
  /** The box, the buttons at its end, and the field. */
  group: RefObject<HTMLDivElement | null>
  end: RefObject<HTMLDivElement | null>
  field: RefObject<HTMLTextAreaElement | null>
  /** Whether the draft fits in the pill. */
  isCompact: boolean
  /** The field's side paddings, which clear the pill's buttons. */
  padding: { paddingLeft: number; paddingRight: number }
}

/**
 * Gives a plain composer the chat composer's shapes: a pill while its draft
 * fits on a line, and the stacked box once it doesn't. Every change of height
 * is animated, and one that comes halfway goes on from where the box is.
 * `files` are how many are shown over the field, which takes the stacked box.
 */
export function useComposerShape(text: string, files = 0): ComposerShape {
  const group = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const running = useRef<Animation[]>([])
  const rest = useRef<ComposerMetrics | null>(null)
  const [size, setSize] = useState({ group: 0, end: 0, font: "" })

  const endInset = size.end + COMPACT_END_GAP
  const isMeasured = size.group > 0
  const isCompact =
    files === 0 &&
    staysCompact(text, size.group - COMPACT_START_INSET - endInset, size.font)

  useLayoutEffect(() => {
    /** Reads the widths, and the height too unless it's still changing. */
    function measure(): void {
      if (!group.current || !end.current || !field.current) return
      const next = {
        group: group.current.clientWidth,
        end: end.current.offsetWidth,
        font: readFont(field.current),
      }
      setSize((last) =>
        last.group === next.group &&
        last.end === next.end &&
        last.font === next.font
          ? last
          : next
      )
      if (rest.current && !isMoving(running.current)) {
        rest.current = readMetrics(group.current, null, field.current)
      }
    }

    measure()
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    if (group.current) observer?.observe(group.current)
    if (end.current) observer?.observe(end.current)
    return () => {
      observer?.disconnect()
      stop(running.current)
      running.current = []
      rest.current = null
    }
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: The text and files change the height without being read here.
  useLayoutEffect(() => {
    if (!isMeasured || !group.current || !field.current) return
    // Read before stopping, so a change halfway goes on from there.
    const from = isMoving(running.current)
      ? readMetrics(group.current, null, field.current)
      : rest.current
    const progress = running.current.map(({ currentTime }) => currentTime)
    stop(running.current)
    const to = readMetrics(group.current, null, field.current)
    const last = rest.current
    rest.current = to
    if (!from || !last || prefersReducedMotion()) return
    if (typeof group.current.animate !== "function") return
    const isSameEnd = last.groupHeight === to.groupHeight
    if (isSameEnd && from.groupHeight === to.groupHeight) return
    if (isSameEnd) {
      // Typing on while it moves doesn't start the movement over.
      for (const [index, animation] of running.current.entries()) {
        animation.play()
        animation.currentTime = progress[index] ?? null
      }
      return
    }
    running.current = morph(group.current, field.current, from, to, morphTiming)
  }, [text, files, isCompact, isMeasured])

  return {
    group,
    end,
    field,
    isCompact,
    padding: {
      paddingLeft: isCompact ? COMPACT_START_INSET : STACKED_PADDING_X,
      paddingRight: isCompact ? endInset : STACKED_PADDING_X,
    },
  }
}

function isMoving(animations: readonly Animation[]): boolean {
  return animations.some(({ playState }) => playState === "running")
}

function stop(animations: readonly Animation[]): void {
  for (const animation of animations) animation.cancel()
}
