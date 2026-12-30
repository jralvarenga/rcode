import { z } from "zod"

import { createAttachment } from "@/lib/chat/attachments"
import { showError } from "@/lib/errors"
import { invoke } from "@/lib/host/host"
import { limitTo } from "@/lib/pictures/limit"
import type { ChatAttachment } from "@/models/chat"

/** Where pictures go: a page's link, or the checkout of a new pull request. */
export type PictureTarget = { page: string } | { folder: string }

/** The kinds every host takes. */
export const pictureTypes = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]
const MAX_BYTES = 10 * 1024 * 1024
const MAX_PICTURES = 10
/** Stands for a picture in a text until it's sent and has an address. */
const SCHEME = "rcode-picture:"
const MARK =
  /!\[(?<alt>(?:\\.|[^\]\\\n])*)\]\(<?rcode-picture:(?<image>[\w-]+)>?(?=[\s)])|rcode-picture:(?<bare>[\w-]+)/g

/**
 * The pictures in texts nobody sent yet. They stay on this computer, in
 * memory, until the person sends the text they are in.
 */
const pending = new Map<string, ChatAttachment>()
/** Where each one that was sent is, so trying again doesn't send it twice. */
const sent = new Map<string, Promise<string>>()
const inTurn = limitTo(3)

/** Keeps the pictures among some files, and says why the others were left. */
export function takePictures(
  files: readonly File[],
  already = 0
): ChatAttachment[] {
  const pictures = files.filter(({ type }) => pictureTypes.includes(type))
  const small = pictures.filter(({ size }) => size <= MAX_BYTES)
  const taken = small.slice(0, Math.max(0, MAX_PICTURES - already))
  const problem =
    pictures.length < files.length
      ? "Only PNG, JPEG, GIF, WebP and SVG pictures can go here."
      : small.length < pictures.length
        ? "A picture can be up to 10 MB."
        : taken.length < small.length
          ? `A comment can have up to ${MAX_PICTURES} pictures.`
          : undefined
  if (problem) {
    showError(problem, "Some files weren’t added", { id: "pictures" })
  }
  return taken.map((file) => {
    const picture = createAttachment("", file)
    pending.set(picture.id, picture)
    return picture
  })
}

/** The address a picture has in a text until it's sent. */
export function pendingAddress({ id }: ChatAttachment): string {
  return `${SCHEME}${id}`
}

/** What to draw for an address in a text that isn't sent, if it's one. */
export function findPending(src: string): ChatAttachment | undefined {
  return src.startsWith(SCHEME)
    ? pending.get(src.slice(SCHEME.length))
    : undefined
}

export function isPending(src: string): boolean {
  return src.startsWith(SCHEME)
}

/** What a person reads for a picture that says nothing about itself. */
export function describePicture(name: string): string {
  const stem = name.replace(/\.[^.]+$/, "").trim() || "Image"
  return stem.replace(/[\\[\]]/g, "\\$&")
}

/** Puts pictures after a text, each in a paragraph of its own. */
export function withPictures(
  text: string,
  pictures: readonly ChatAttachment[]
): string {
  const images = pictures.map(
    (picture) =>
      `![${describePicture(picture.name)}](${pendingAddress(picture)})`
  )
  return [text.trim(), ...images].filter(Boolean).join("\n\n")
}

/** Splits a text from the pictures after it, to show them as pictures. */
export function splitPictures(text: string): {
  text: string
  pictures: ChatAttachment[]
  /** How many were lost to a restart. */
  missing: number
} {
  const pictures: ChatAttachment[] = []
  let missing = 0
  const rest = text.replace(
    /!\[(?:\\.|[^\]\\\n])*\]\(rcode-picture:([\w-]+)\)/g,
    (_, id: string) => {
      const picture = pending.get(id)
      if (picture) pictures.push(picture)
      else missing += 1
      return ""
    }
  )
  return { text: rest.trim(), pictures, missing }
}

/**
 * Sends the pictures in a text and puts their addresses in it. It fails
 * whole, so no text goes out with a picture missing.
 */
export async function settlePictures(
  target: PictureTarget,
  text: string
): Promise<string> {
  const ids = new Set(idsIn(text))
  if (!ids.size) return text
  if ([...ids].some((id) => !pending.has(id))) {
    throw new Error(
      "A picture in it is gone, since rcode was closed. Remove it, or add it again."
    )
  }
  const addresses = new Map(
    await Promise.all(
      [...ids].map(async (id) => [id, await sendOnce(target, id)] as const)
    )
  )
  return text.replace(MARK, (mark, ...rest) => {
    const { alt, image, bare } = rest.at(-1) as Record<
      string,
      string | undefined
    >
    const id = image ?? bare ?? ""
    const address = addresses.get(id) ?? mark
    if (!image) return address
    const name = pending.get(id)?.name ?? ""
    return `![${alt || describePicture(name)}](${address}`
  })
}

/** Forgets the pictures of a text that was sent or dropped. */
export function dropPictures(text: string): void {
  for (const id of idsIn(text)) dropPicture(id)
}

export function dropPicture(id: string): void {
  const url = pending.get(id)?.url
  if (url) URL.revokeObjectURL(url)
  pending.delete(id)
  for (const key of sent.keys()) if (key.startsWith(`${id} `)) sent.delete(key)
}

function idsIn(text: string): string[] {
  return Array.from(
    text.matchAll(MARK),
    ({ groups }) => groups?.image ?? groups?.bare ?? ""
  )
}

function sendOnce(target: PictureTarget, id: string): Promise<string> {
  const place = "page" in target ? target.page : target.folder
  const key = `${id} ${place}`
  const known = sent.get(key)
  if (known) return known
  const file = pending.get(id)?.file
  if (!file) return Promise.reject(new Error("A picture couldn’t be read."))
  const sending = inTurn(() => send(target, file))
  sent.set(key, sending)
  sending.catch(() => sent.delete(key))
  return sending
}

async function send(target: PictureTarget, file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const [name, place] = Object.entries(target)[0] ?? ["page", ""]
  const headers = {
    "file-name": encodeURIComponent(file.name),
    [name]: encodeURIComponent(place),
  }
  const address = await invoke("send_picture", {}, { headers, bytes }).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
  return z.string().min(1).parse(address)
}
