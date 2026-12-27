import { z } from "zod"

const height = z.number().positive()

/** What a page's frame says. The page itself could say it too. */
const messageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("size"), height }),
  z.object({ type: z.literal("ready") }),
  z.object({
    type: z.literal("measured"),
    id: z.number(),
    height,
    overflow: z.number(),
    text: z.string().max(8000),
  }),
  z.object({
    type: z.literal("problem"),
    kind: z.enum(["error", "blocked", "console"]),
    text: z.string().max(500),
  }),
])

export type PageMessage = z.infer<typeof messageSchema>

const envelopeSchema = z.object({ from: z.literal("rcode-page") })

export function readMessage(data: unknown): PageMessage | undefined {
  if (!envelopeSchema.safeParse(data).success) return undefined
  return messageSchema.safeParse(data).data
}

/** Taller pages scroll within their frame. */
const MAX_HEIGHT = 2_000

export function fitHeight(height: number): number {
  return Math.min(MAX_HEIGHT, Math.max(24, Math.ceil(height)))
}
