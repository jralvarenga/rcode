/** The kinds of video a reply can show. Rust checks the same list. */
const videoExtensions = new Set(["mp4", "m4v", "mov", "webm", "ogv"])

/**
 * Whether an image an agent wrote is a video on this computer: a path or a
 * `file://` address, never a web address, which would load by itself.
 */
export function isLocalVideo(src: string): boolean {
  // A Windows drive, such as `C:`, reads like a scheme but isn't one.
  const isDrive = /^[a-z]:[\\/]/i.test(src)
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(src)?.[1]?.toLowerCase()
  if (scheme && scheme !== "file" && !isDrive) return false
  const path = src.replace(/[?#].*$/, "")
  const extension = /\.([a-z\d]+)$/i.exec(path)?.[1]?.toLowerCase()
  return Boolean(extension && videoExtensions.has(extension))
}

/** The file's name at the end of a path or address. */
export function fileName(src: string): string {
  const path = src.replace(/[?#].*$/, "").replace(/[\\/]+$/, "")
  const name = path.slice(
    Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1
  )
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** A video's length as a clock, such as `0:07` or `1:02:03`. */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return ""
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = String(total % 60).padStart(2, "0")
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`
}
