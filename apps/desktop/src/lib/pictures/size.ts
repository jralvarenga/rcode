/** The tallest one is drawn in a text. The rest shows in the viewer. */
const TALLEST = 560
/** Badges and emoji stand in a line of text, up to this height. */
const LINE_HEIGHT = 40

export type PictureSize = { width: number; height: number }

/** A size someone wrote in HTML, when it's in pixels. */
export function readPixels(value: unknown): number | undefined {
  const text = String(value ?? "").trim()
  const pixels = /^\d+(?:\.\d+)?(?:px)?$/i.test(text) ? parseFloat(text) : 0
  return pixels > 0 ? pixels : undefined
}

/**
 * How large to draw a picture: as large as was asked, or its own size, and
 * never taller than the text can hold. Unknown until there are both a width
 * and a height to tell from.
 */
export function shownSize(
  asked: Partial<PictureSize>,
  own?: PictureSize
): PictureSize | undefined {
  const ratio = own
    ? own.width / own.height
    : asked.width && asked.height
      ? asked.width / asked.height
      : undefined
  if (!ratio) return undefined
  const width =
    asked.width ?? (asked.height ? asked.height * ratio : own?.width)
  if (!width) return undefined
  const height = width / ratio
  const scale = Math.min(1, TALLEST / height)
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  }
}

/** Whether it's part of a line, like a badge, and not a picture to look at. */
export function isInline({ height }: PictureSize): boolean {
  return height <= LINE_HEIGHT
}
