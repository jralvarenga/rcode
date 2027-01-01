const easing = "cubic-bezier(0.22, 1, 0.36, 1)"

/** The composer growing or folding back while it stays in place. */
export const morphTiming: KeyframeAnimationOptions = { duration: 240, easing }

/**
 * Sending a message. The composer, the new message and the messages above it
 * share this timing, so they read as one movement.
 */
export const sendTiming: KeyframeAnimationOptions = { duration: 420, easing }

/** Returns whether movement should be skipped. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

/**
 * Moves an element from `offset` pixels below its place back to it. One that
 * is still moving continues from where it is.
 */
export function slideIn(element: HTMLElement, offset: number): void {
  const from = offset + currentOffset(element)
  if (Math.abs(from) < 1 || typeof element.animate !== "function") return
  element.animate(
    [{ transform: `translateY(${from}px)` }, { transform: "none" }],
    sendTiming
  )
}

/** Returns how far a running animation currently moves an element down. */
function currentOffset(element: HTMLElement): number {
  const { transform } = getComputedStyle(element)
  return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42
}
