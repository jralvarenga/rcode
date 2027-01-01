import { cn } from "@repo/ui/lib/utils"
import type { ComposerMetrics } from "@/lib/chat/composer-entry"

/**
 * The shape every composer shares: one 44px pill while the draft fits on a
 * line, and the stacked shape, field over a row of buttons, once it wraps.
 */

/** The text's inset in the pill, past the button at its start. */
export const COMPACT_START_INSET = 44
/** The gap between the text and the buttons at the end of the pill. */
export const COMPACT_END_GAP = 16
/** The text's inset in the stacked shape. */
export const STACKED_PADDING_X = 12

/** The surface of the composer's input group, pill or stacked. */
export function composerSurface(compact: boolean): string {
  return cn(
    "h-auto flex-col items-stretch border-0 bg-card shadow-sm ring-1 ring-input dark:bg-card",
    compact ? "rounded-[22px]" : "rounded-2xl"
  )
}

/**
 * The field's own shape. In the pill it pulls the button row up beside it
 * (`-mb-11`), so text and buttons share one 44px line.
 */
export function composerField(compact: boolean): string {
  return cn(
    "relative z-0 max-h-[28svh] w-full overflow-y-auto text-sm leading-6 scroll-fade-4",
    compact
      ? "-mb-11 min-h-11 overflow-y-hidden pt-2.5 pb-2.5 scroll-fade-none"
      : "mb-0 min-h-16 pt-2.5 pb-1"
  )
}

/** The row of buttons under the field, or beside it in the pill. */
export const composerButtonRow =
  "pointer-events-none relative z-10 h-11 w-full cursor-default items-center justify-between px-2 py-0"

let measureContext: CanvasRenderingContext2D | null | undefined

/** Returns a shared 2D canvas context for single-line width measurement. */
function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext !== undefined) return measureContext
  measureContext =
    typeof document === "undefined"
      ? null
      : document.createElement("canvas").getContext("2d")
  return measureContext
}

/** Returns whether a draft still fits on one line `width` pixels wide. */
export function fitsCompactLine(
  text: string,
  width: number,
  font: string
): boolean {
  if (!text) return true
  if (text.includes("\n") || width <= 0) return false
  const context = getMeasureContext()
  if (!context || !font) return text.length < 48
  context.font = font
  return context.measureText(text).width <= width
}

/**
 * Returns whether the composer stays a pill: the draft is empty, or has no
 * line break and fits the room the pill leaves it. Without a width yet, it
 * stays one.
 */
export function staysCompact(
  text: string,
  width: number,
  font: string
): boolean {
  if (!text) return true
  if (text.includes("\n")) return false
  return width <= 0 || fitsCompactLine(text, width, font)
}

/** Returns the font a textarea draws with, for measuring its text. */
export function readFont(textarea: HTMLTextAreaElement): string {
  const style = getComputedStyle(textarea)
  return `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
}

/**
 * Reads the live geometry and animated box styles of the composer slots.
 */
export function readMetrics(
  group: HTMLElement,
  attach: HTMLElement | null,
  textarea: HTMLTextAreaElement
): ComposerMetrics {
  const groupStyle = getComputedStyle(group)
  const textareaStyle = getComputedStyle(textarea)
  return {
    groupHeight: group.getBoundingClientRect().height,
    radius: groupStyle.borderTopLeftRadius,
    attachHeight: attach?.getBoundingClientRect().height ?? 0,
    textareaHeight: textarea.getBoundingClientRect().height,
    marginBottom: textareaStyle.marginBottom,
    paddingLeft: textareaStyle.paddingLeft,
    paddingRight: textareaStyle.paddingRight,
    paddingBottom: textareaStyle.paddingBottom,
  }
}

/** Animates the composer's box and its textarea from one shape to another. */
export function morph(
  group: HTMLElement,
  textarea: HTMLTextAreaElement,
  from: ComposerMetrics,
  to: ComposerMetrics,
  timing: KeyframeAnimationOptions
): Animation[] {
  return [
    group.animate(
      [
        {
          height: `${from.groupHeight}px`,
          borderRadius: from.radius,
          overflow: "hidden",
        },
        {
          height: `${to.groupHeight}px`,
          borderRadius: to.radius,
          overflow: "hidden",
        },
      ],
      timing
    ),
    textarea.animate(
      [
        {
          height: `${from.textareaHeight}px`,
          minHeight: "0px",
          marginBottom: from.marginBottom,
          paddingLeft: from.paddingLeft,
          paddingRight: from.paddingRight,
          paddingBottom: from.paddingBottom,
          overflowY: "hidden",
        },
        {
          height: `${to.textareaHeight}px`,
          minHeight: "0px",
          marginBottom: to.marginBottom,
          paddingLeft: to.paddingLeft,
          paddingRight: to.paddingRight,
          paddingBottom: to.paddingBottom,
          overflowY: "hidden",
        },
      ],
      timing
    ),
  ]
}
