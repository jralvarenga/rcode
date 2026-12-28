import type { DeviceElement } from "@/models/device"

/** How far one can move and still be the same, from 0 to 1. */
const MAX_MOVE = 0.35

export const center = ({ x, y, width, height }: DeviceElement) => ({
  x: x + width / 2,
  y: y + height / 2,
})

/** One line for an agent: `e3 Button "Sign in" [disabled]`. */
export function describeElement(element: DeviceElement, ref: string): string {
  const { role, label, value, id, isEnabled } = element
  const { x, y } = center(element)
  return [
    ref,
    role || "Element",
    label && JSON.stringify(label),
    value && value !== label && `value=${JSON.stringify(value)}`,
    id && `id=${id}`,
    `at ${x.toFixed(2)},${y.toFixed(2)}`,
    !isEnabled && "[disabled]",
  ]
    .filter(Boolean)
    .join(" ")
}

/**
 * Finds what an agent saw on the screen as it's now, so a tap never lands on
 * something that took its place.
 */
export function findAgain(
  seen: DeviceElement,
  now: readonly DeviceElement[]
): DeviceElement | undefined {
  const from = center(seen)
  const distance = (element: DeviceElement) => {
    const to = center(element)
    return Math.hypot(to.x - from.x, to.y - from.y)
  }
  return now
    .filter(
      (element) =>
        element.role === seen.role &&
        element.label === seen.label &&
        element.id === seen.id &&
        distance(element) <= MAX_MOVE
    )
    .sort((a, b) => distance(a) - distance(b))[0]
}
