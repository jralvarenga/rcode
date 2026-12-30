import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { limitTo } from "@/lib/pictures/limit"
import { queryClient } from "@/lib/query-client"

/** A picture that was read, ready to draw at its own size. */
export type LoadedPicture = { url: string; width: number; height: number }

const KIND = "picture"
const KEEP_MS = 30 * 60_000
/** Each one can start a CLI, so a page full of them takes turns. */
const inTurn = limitTo(4)

/**
 * A picture on the page of an issue or a pull request, read by its host's own
 * account. The page never asks for its address itself.
 */
export function pictureOptions(page: string, src: string) {
  return queryOptions({
    queryKey: [KIND, page, src],
    queryFn: () =>
      inTurn(async () => {
        const bytes = await callDesktop(
          "read_picture",
          { page, src },
          z.instanceof(ArrayBuffer)
        )
        return measure(bytes)
      }),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: KEEP_MS,
  })
}

/** Decodes it first, so it has its place before it's drawn. */
async function measure(bytes: ArrayBuffer): Promise<LoadedPicture> {
  const url = URL.createObjectURL(
    new Blob([bytes], isText(bytes) ? { type: "image/svg+xml" } : undefined)
  )
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    // An SVG can have no size of its own.
    const { naturalWidth: width, naturalHeight: height } = image
    return { url, width: width || 300, height: height || 150 }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

/** Of the pictures rcode reads, only SVG is text, and needs its type said. */
function isText(bytes: ArrayBuffer): boolean {
  const start = new TextDecoder().decode(bytes.slice(0, 64)).trimStart()
  return start.startsWith("<")
}

// What leaves the cache leaves the memory too.
queryClient.getQueryCache().subscribe(({ type, query }) => {
  if (type !== "removed" || query.queryKey[0] !== KIND) return
  const picture = query.state.data as LoadedPicture | undefined
  if (picture) URL.revokeObjectURL(picture.url)
})
