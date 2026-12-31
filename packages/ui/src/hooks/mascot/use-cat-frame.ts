import {
  type CatAnimation,
  catFrames,
  nextChange,
} from "@repo/ui/lib/mascot/frames"
import { useEffect, useState, useSyncExternalStore } from "react"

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

type FocusSource = {
  /** Calls `onChange` when the focus may have changed, until unsubscribed. */
  subscribe: (onChange: () => void) => () => void
  isFocused: () => boolean
}

let focus: FocusSource | undefined

/**
 * Has the cat hold still while no window of the app has the focus, as `source`
 * says, and not only while she can't be seen. An app calls it once, before it
 * draws her. The landing page doesn't, so she moves wherever she can be seen.
 */
export function holdCatWhileAway(source: FocusSource): void {
  focus = source
}

function subscribeFocus(onChange: () => void): () => void {
  return focus?.subscribe(onChange) ?? (() => undefined)
}

/** Whether the app said to hold still while away, and it is. */
function useIsAway(): boolean {
  return useSyncExternalStore(
    subscribeFocus,
    () => focus?.isFocused() === false,
    () => false
  )
}

const REDUCED = "(prefers-reduced-motion: reduce)"

function subscribeReduced(onChange: () => void): () => void {
  const query = matchMedia(REDUCED)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

/** Whether the person asked their system for less movement. */
export function useIsReduced(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => matchMedia(REDUCED).matches,
    () => false
  )
}

/**
 * Which frame of an animation shows now. A new animation starts from its
 * first frame. It holds still while paused, while nobody can see it and,
 * when the app asks, while it's away (`holdCatWhileAway`), and stays on the
 * first frame for people who'd rather not see movement: every animation's
 * first frame is a pose that says what it is. Frames that look like the one
 * before them only add their time, so they wake nothing.
 */
export function useCatFrame(animation: CatAnimation, isPaused = false): number {
  const isReduced = useIsReduced()
  const isHidden = useIsHidden()
  const isAway = useIsAway()
  const [shown, setShown] = useState({ animation, index: 0 })
  const frames = catFrames(animation)
  const index = shown.animation === animation ? shown.index : 0
  const isStill = isPaused || isReduced || isHidden || isAway

  useEffect(() => {
    const next = isStill ? null : nextChange(frames, index)
    if (!next) return
    const timer = window.setTimeout(
      () => setShown({ animation, index: next.index }),
      next.ms
    )
    return () => window.clearTimeout(timer)
  }, [animation, frames, index, isStill])

  return isReduced ? 0 : index
}
