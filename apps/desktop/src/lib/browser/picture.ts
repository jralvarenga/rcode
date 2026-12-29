import { RENDER_SCALE, type Rect } from "@/lib/browser/page"

/**
 * Cuts a part out of a picture of the view, or makes it as large as the page.
 * The browser could do both, but it changes the page's size for a moment then,
 * which breaks what the person sees and any recording.
 */
export async function trimPicture(
  data: string,
  { area, type }: { area?: Rect; type: "image/png" | "image/jpeg" }
): Promise<string> {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  const picture = await createImageBitmap(new Blob([bytes], { type }))
  const canvas = document.createElement("canvas")
  const from = area ?? {
    x: 0,
    y: 0,
    width: picture.width / RENDER_SCALE,
    height: picture.height / RENDER_SCALE,
  }
  // A part stays as sharp as it was taken.
  const scale = area ? RENDER_SCALE : 1
  canvas.width = Math.max(1, Math.round(from.width * scale))
  canvas.height = Math.max(1, Math.round(from.height * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new Error("The picture couldn’t be made.")
  context.imageSmoothingQuality = "high"
  context.drawImage(
    picture,
    from.x * RENDER_SCALE,
    from.y * RENDER_SCALE,
    from.width * RENDER_SCALE,
    from.height * RENDER_SCALE,
    0,
    0,
    canvas.width,
    canvas.height
  )
  picture.close()
  return canvas.toDataURL(type, 0.8).replace(/^data:[^,]*,/, "")
}
