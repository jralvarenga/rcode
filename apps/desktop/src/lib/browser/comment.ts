import type { Rect } from "@/lib/browser/page"
import type { PointedElement } from "@/lib/browser/scripts"
import { shortAddress } from "@/lib/browser/url"

/** What a comment points at: elements, or a part of the page. */
export type Picked = { elements: PointedElement[]; region?: Rect }

const quote = (text: string) => `\`${text.replaceAll("`", "'")}\``

function describeElement(element: PointedElement): string {
  const { tag, text, selector, components, source } = element
  const words = text.replace(/\s+/g, " ").trim().slice(0, 80)
  return [
    `- ${quote(`<${tag}>`)}${words ? ` ${JSON.stringify(words)}` : ""}`,
    selector && `selector ${quote(selector)}`,
    components.length > 0 &&
      `component ${quote(components.slice(0, 3).join(" in "))}`,
    source && `source ${quote(source)}`,
  ]
    .filter(Boolean)
    .join(", ")
}

/** Writes a comment on a page so the agent finds what it points at. */
export function writeComment(
  comment: string,
  { elements, region }: Picked,
  page: { url: string; title: string }
): string {
  const title = page.title.replace(/\s+/g, " ").trim().slice(0, 120)
  const name = title && title !== shortAddress(page.url) ? ` (${title})` : ""
  const lines = elements.map(describeElement)
  if (region) {
    const { x, y, width, height } = region
    const [left, top, across, down] = [x, y, width, height].map(Math.round)
    lines.push(`- The ${across} × ${down} area at ${left}, ${top}`)
  }
  return `${comment.trim()}\n\nOn ${page.url}${name}, shown in the attached picture:\n${lines.join("\n")}`
}

/** The part of the page to show with a comment, with some of what's around. */
export function areaOf(
  { elements, region }: Picked,
  page: { width: number; height: number }
): Rect | undefined {
  const rects = [
    ...elements.map(({ rect }) => rect),
    ...(region ? [region] : []),
  ]
  if (rects.length === 0) return undefined
  const around = region ? 0 : 24
  const left = Math.max(0, Math.min(...rects.map(({ x }) => x)) - around)
  const top = Math.max(0, Math.min(...rects.map(({ y }) => y)) - around)
  const right = Math.min(
    page.width,
    Math.max(...rects.map(({ x, width }) => x + width)) + around
  )
  const bottom = Math.min(
    page.height,
    Math.max(...rects.map(({ y, height }) => y + height)) + around
  )
  if (right - left < 1 || bottom - top < 1) return undefined
  return { x: left, y: top, width: right - left, height: bottom - top }
}
