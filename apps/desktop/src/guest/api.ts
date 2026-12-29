// What the guest page asks rcode (FR-RM-5). It only knows the routes under
// `/api/guest`, and its session is a cookie it never reads.
import { z } from "zod"

import { type GuestFrame, guestFrameSchema } from "@/models/guest"

/** What the link's `#` holds: the token once, then the share it opened. */
export type Arrival =
  | { kind: "token"; token: string }
  | { kind: "share"; shareId: string }
  | { kind: "none" }

/** 32 random bytes, in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/
const SHARE = /^share=([0-9a-f]{32})$/

/** Reads what the address's `#` holds. */
export function readArrival(hash: string): Arrival {
  const text = hash.replace(/^#/, "")
  if (TOKEN.test(text)) return { kind: "token", token: text }
  const share = SHARE.exec(text)?.[1]
  return share ? { kind: "share", shareId: share } : { kind: "none" }
}

/** Why rcode refused something, in words a guest reads. */
const reasons: Record<string, string> = {
  invalid: "This link doesn’t work anymore.",
  used: "This link was already opened in another browser.",
  badName: "Use a name without special characters.",
  empty: "Write a message first.",
  tooLong: "That message is too long.",
  tooManyFiles: "A message takes 4 files at most.",
  tooLarge: "That’s more than this chat takes at once.",
  unsupported: "That file isn’t what its name says.",
  busy: "Your earlier messages still wait. Try again once they’re answered.",
  tooFast: "That was a lot at once. Wait a minute and try again.",
}

/** A refusal of rcode's, with its reason. */
export class GuestError extends Error {
  readonly reason: string

  constructor(reason: string) {
    super(reasons[reason] ?? "Something went wrong. Try again.")
    this.reason = reason
  }
}

const refusalSchema = z.object({ reason: z.string() })

async function fail(response: Response): Promise<never> {
  const body = await response.json().catch(() => undefined)
  const parsed = refusalSchema.safeParse(body)
  throw new GuestError(parsed.success ? parsed.data.reason : "unknown")
}

function query(shareId: string): string {
  return `?share=${encodeURIComponent(shareId)}`
}

/** Trades the link's token for this browser's session. */
export async function redeem(token: string, name: string): Promise<string> {
  const response = await fetch("/api/guest/redeem", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credential: token, name }),
  })
  if (!response.ok) return fail(response)
  const { shareId } = z
    .object({ shareId: z.string() })
    .parse(await response.json())
  return shareId
}

/** Whether this browser still has the share. */
export async function hasSession(shareId: string): Promise<boolean> {
  const response = await fetch(`/api/guest/session${query(shareId)}`)
  return response.ok
}

/** Sends one file, which waits for the message that takes it. */
export async function upload(shareId: string, file: File): Promise<string> {
  const response = await fetch(`/api/guest/uploads${query(shareId)}`, {
    method: "POST",
    headers: {
      "content-type": file.type || "application/octet-stream",
      "x-file-name": encodeURIComponent(file.name),
    },
    body: file,
  })
  if (!response.ok) return fail(response)
  return z.object({ id: z.string() }).parse(await response.json()).id
}

/** Writes a message for the person, with files sent before. */
export async function submit(
  shareId: string,
  text: string,
  files: readonly string[]
): Promise<void> {
  const response = await fetch(`/api/guest/messages${query(shareId)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, files }),
  })
  if (!response.ok) await fail(response)
}

/** Where a file of the chat opens. */
export function fileUrl(shareId: string, fileId: string): string {
  return `/api/guest/files/${encodeURIComponent(fileId)}${query(shareId)}`
}

interface Handlers {
  onFrame: (frame: GuestFrame) => void
  onEnded: () => void
}

/** Follows the chat as it changes, until the link ends. */
export function follow(shareId: string, { onFrame, onEnded }: Handlers) {
  const source = new EventSource(`/api/guest/stream${query(shareId)}`)
  source.addEventListener("view", (event) => {
    const parsed = guestFrameSchema.safeParse(
      JSON.parse((event as MessageEvent<string>).data)
    )
    if (parsed.success) onFrame(parsed.data)
  })
  source.addEventListener("ended", () => {
    source.close()
    onEnded()
  })
  return () => source.close()
}
