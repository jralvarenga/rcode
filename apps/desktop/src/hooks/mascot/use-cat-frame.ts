import { useReducedMotion } from "motion/react"
import { useEffect, useState, useSyncExternalStore } from "react"

import { type CatAnimation, catFrames } from "@/lib/mascot/frames"

function subscribe(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange)
  return () => document.removeEventListener("visibilitychange", onChange)
}

/** Whether the page can't be seen, such as behind a hidden window. */
function useIsHidden(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => document.hidden,
    () => false
  )
}

/**
 * Which frame of an animation shows now. A new animation starts from its
 * first frame. It holds still while paused and while nobody can see it, and
 * stays on the first frame for people who'd rather not see movement: every
 * animation's first frame is a pose that says what it is.
 */
export function useCatFrame(animation: CatAnimation, isPaused = false): number {
  const isReduced = Boolean(useReducedMotion())
  const isHidden = useIsHidden()
  const [shown, setShown] = useState({ animation, index: 0 })
  const frames = catFrames(animation)
  const index = shown.animation === animation ? shown.index : 0
  const isStill = isPaused || isReduced || isHidden || frames.length < 2

  useEffect(() => {
    if (isStill) return
    const timer = window.setTimeout(
      () => setShown({ animation, index: (index + 1) % frames.length }),
      frames[index]?.ms ?? 0
    )
    return () => window.clearTimeout(timer)
  }, [animation, frames, index, isStill])

  return isReduced ? 0 : index
}
