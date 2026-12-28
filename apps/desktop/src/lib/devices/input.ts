import type { DeviceButton, DeviceInput } from "@/models/device"

export type Point = { x: number; y: number }
type Box = { left: number; top: number; width: number; height: number }

const keys: Partial<Record<string, DeviceButton>> = {
  Enter: "enter",
  Backspace: "backspace",
  Delete: "delete",
  Escape: "escape",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
}

/** What a key does on the device, or nothing when it's for rcode. */
export function keyInput(event: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  isComposing?: boolean
}): DeviceInput | undefined {
  // Tab stays out, so the keyboard can leave the screen.
  if (event.metaKey || event.ctrlKey || event.isComposing) return
  const button = keys[event.key]
  if (button) return { kind: "press", button }
  // Every other key has a longer name, and an emoji is one character of two.
  if ([...event.key].length === 1) return { kind: "text", text: event.key }
}

/**
 * Where a pointer is on a picture that keeps its shape inside its box, from 0
 * to 1. Outside of the picture it's nothing, or its edge when `clamps`.
 */
export function pointOn(
  pointer: Point,
  box: Box,
  picture: { width: number; height: number },
  clamps: boolean
): Point | undefined {
  const scale = Math.min(box.width / picture.width, box.height / picture.height)
  if (!Number.isFinite(scale) || scale <= 0) return
  const width = picture.width * scale
  const height = picture.height * scale
  const x = (pointer.x - box.left - (box.width - width) / 2) / width
  const y = (pointer.y - box.top - (box.height - height) / 2) / height
  if (!clamps && (x < 0 || y < 0 || x > 1 || y > 1)) return
  return { x: Math.min(Math.max(x, 0), 1), y: Math.min(Math.max(y, 0), 1) }
}

/** Adds an input to the ones that wait. Only the last of several moves counts. */
export function queueInput(
  waiting: readonly DeviceInput[],
  input: DeviceInput
): DeviceInput[] {
  const last = waiting.at(-1)
  const isMove = (input?: DeviceInput) =>
    input?.kind === "touch" && input.phase === "move"
  if (isMove(input) && isMove(last)) return [...waiting.slice(0, -1), input]
  if (input.kind === "text" && last?.kind === "text") {
    const text = last.text + input.text
    return [...waiting.slice(0, -1), { kind: "text", text }]
  }
  return [...waiting, input]
}
