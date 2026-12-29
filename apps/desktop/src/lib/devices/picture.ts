import { readFrame } from "@/lib/devices/commands"
import type { ToolImage } from "@/lib/orchestration/tool"
import type { Platform } from "@/models/device"

/** Enough to read small text, and what models scale pictures down to. */
const LONGEST_SIDE = 1568

/** A device's screen, small enough to send to an agent. */
export async function takePicture(
  platform: Platform,
  id: string
): Promise<ToolImage> {
  const png = await readFrame(platform, id)
  const screen = await createImageBitmap(new Blob([png], { type: "image/png" }))
  const scale = Math.min(
    1,
    LONGEST_SIDE / Math.max(screen.width, screen.height)
  )
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(screen.width * scale)
  canvas.height = Math.round(screen.height * scale)
  canvas.getContext("2d")?.drawImage(screen, 0, 0, canvas.width, canvas.height)
  screen.close()
  const mimeType = "image/jpeg"
  const data = canvas.toDataURL(mimeType, 0.8).split(",")[1]
  if (!data) throw new Error("The screenshot couldn't be read.")
  return { data, mimeType }
}
