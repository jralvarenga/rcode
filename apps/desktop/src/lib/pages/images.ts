/** Every quoted or `url()` address of an image on this computer. */
const LOCAL_IMAGE =
  /(["'`(])((?:file:\/\/)?(?:\/(?!\/)|[a-z]:[\\/])[^"'`()<>\n]{1,1000}?\.(?:png|jpe?g|gif|webp|avif|svg))(?=["'`)])/gi

const MEDIA_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  svg: "image/svg+xml",
}

/**
 * Puts the local images a page names into it, since a page can't read files.
 * It also keeps them when the originals are gone. Returns the ones that
 * couldn't be read as `missing`.
 */
export async function embedImages(
  html: string,
  read: (path: string) => Promise<ArrayBuffer>,
  maxLength: number
): Promise<{ html: string; missing: string[] }> {
  const counts = new Map<string, number>()
  for (const [, , path] of html.matchAll(LOCAL_IMAGE)) {
    if (path) counts.set(path, (counts.get(path) ?? 0) + 1)
  }
  if (counts.size > 16)
    throw new Error("Embed at most 16 local images per page.")
  const images = new Map<string, string>()
  const missing: string[] = []
  let length = html.length
  for (const [path, count] of counts) {
    const bytes = await read(path).catch(() => undefined)
    if (!bytes) {
      missing.push(path)
      continue
    }
    const url = toDataUrl(path, bytes)
    length += (url.length - path.length) * count
    if (length > maxLength)
      throw new Error("The page's embedded images exceed its size limit.")
    images.set(path, url)
  }
  return {
    html: html.replace(
      LOCAL_IMAGE,
      (_match, open: string, path: string) =>
        `${open}${images.get(path) ?? path}`
    ),
    missing,
  }
}

function toDataUrl(path: string, bytes: ArrayBuffer): string {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? ""
  const type = MEDIA_TYPES[extension] ?? `image/${extension}`
  const view = new Uint8Array(bytes)
  let text = ""
  // In pieces, since a call only takes so many arguments.
  for (let at = 0; at < view.length; at += 32_768) {
    text += String.fromCharCode(...view.subarray(at, at + 32_768))
  }
  return `data:${type};base64,${btoa(text)}`
}
