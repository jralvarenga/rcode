import { useEffect, useRef, useState } from "react"

import { prefersReducedMotion } from "@/lib/chat/motion"

/** How long a burst of text takes to appear, whatever its size. */
const CATCH_UP_MS = 160
/** Markdown is parsed again on every step, so steps are two frames apart. */
const STEP_MS = 32
/** The last words are still coming in this long after they are revealed. */
const SETTLE_MS = 600

interface Options {
  text: string
  /** Whether more text can still arrive. */
  isLive: boolean
  /** Whether to start from the first word, instead of the text there is. */
  fromStart: boolean
}

/**
 * Reveals streamed text at an even pace. Agents deliver it in bursts, from one
 * word to a paragraph, so this catches up word by word and never falls behind
 * by more than a moment.
 */
export function useSmoothText({ text, isLive, fromStart }: Options): {
  text: string
  isRevealing: boolean
} {
  const [shown, setShown] = useState(() =>
    fromStart && !prefersReducedMotion() ? wordEnd(text, 1) : text.length
  )
  const position = useRef(shown)
  const target = useRef(text)
  target.current = text
  const isBehind = shown < text.length
  const isActive = isLive || isBehind
  const [isSettling, setIsSettling] = useState(isActive)

  useEffect(() => {
    if (isActive) {
      setIsSettling(true)
      return
    }
    const timer = setTimeout(() => setIsSettling(false), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [isActive])

  // Runs until everything is on screen: text can still arrive before the last
  // step is drawn.
  useEffect(() => {
    if (!isBehind) return
    if (prefersReducedMotion()) {
      position.current = target.current.length
      setShown(position.current)
      return
    }
    let frame = 0
    let last = performance.now()

    function step(now: number): void {
      const elapsed = now - last
      if (elapsed >= STEP_MS) {
        last = now
        const { length } = target.current
        const rest = length - position.current
        const share = 1 - Math.exp(-elapsed / CATCH_UP_MS)
        position.current += Math.min(rest, Math.max(3, rest * share))
        const end = wordEnd(target.current, Math.floor(position.current))
        setShown((current) => Math.max(current, end))
      }
      frame = requestAnimationFrame(step)
    }

    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [isBehind])

  return {
    text: isBehind ? text.slice(0, shown) : text,
    isRevealing: isActive || isSettling,
  }
}

/** Moves a position forward to the end of its word, so none shows in halves. */
function wordEnd(text: string, position: number): number {
  const next = text.slice(position).search(/\s/)
  return next === -1 ? text.length : position + next
}
