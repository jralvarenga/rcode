// What a guest link shares of one chat (FR-RM-5). The guest page reads these
// too, so this file imports nothing of rcode's.
import { z } from "zod"

/** A file of the chat a guest may open. */
export const guestFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  isImage: z.boolean(),
})

const toolKinds = [
  "command",
  "edit",
  "read",
  "search",
  "web",
  "agent",
  "other",
] as const

export const guestPartSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.enum(["text", "thinking", "planDocument", "notice"]),
    text: z.string(),
  }),
  z.object({
    type: z.literal("plan"),
    steps: z.array(
      z.object({
        text: z.string(),
        status: z.enum(["pending", "running", "done"]),
      })
    ),
  }),
  z.object({
    type: z.literal("tool"),
    kind: z.enum(toolKinds).catch("other"),
    subject: z.string(),
    status: z.enum(["running", "done", "failed", "declined"]),
    output: z.string().nullable(),
  }),
  z.object({ type: z.literal("html"), title: z.string() }),
])

export const guestTurnSchema = z.object({
  id: z.string(),
  status: z.enum(["running", "completed", "interrupted", "failed"]),
  prompt: z
    .object({
      text: z.string(),
      /** Who wrote it, when it was a guest. */
      guest: z.string().nullable(),
      files: z.array(guestFileSchema),
    })
    .nullable(),
  parts: z.array(guestPartSchema),
})

/** The chat as a guest sees it. */
export const guestViewSchema = z.object({
  title: z.string(),
  /** Whether its agent is at work. */
  isWorking: z.boolean(),
  /** Earlier turns left out. */
  earlier: z.number(),
  turns: z.array(guestTurnSchema),
})

/** A message a guest wrote, as the guest sees it. */
export const guestMessageSchema = z.object({
  id: z.string(),
  text: z.string(),
  status: z.enum(["pending", "sent", "dismissed"]),
  submittedAt: z.number(),
  files: z.array(z.object({ name: z.string(), size: z.number() })),
})

/** What the guest page gets each time something changes. */
export const guestFrameSchema = z.object({
  share: z.object({
    shareId: z.string(),
    guestName: z.string().nullable(),
    expiresAt: z.number(),
    messages: z.array(guestMessageSchema),
  }),
  chat: guestViewSchema.nullable(),
})

export type GuestFile = z.infer<typeof guestFileSchema>
export type GuestPart = z.infer<typeof guestPartSchema>
export type GuestTurn = z.infer<typeof guestTurnSchema>
export type GuestView = z.infer<typeof guestViewSchema>
export type GuestMessage = z.infer<typeof guestMessageSchema>
export type GuestFrame = z.infer<typeof guestFrameSchema>

/** The limits Rust keeps to, which the guest page says before sending. */
export const GUEST_LIMITS = {
  text: 4000,
  name: 40,
  files: 4,
  messageBytes: 10 * 1024 * 1024,
  waitingBytes: 20 * 1024 * 1024,
  pending: 3,
} as const

/** A guest's waiting file, as the person sees it. */
export const waitingFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
  isImage: z.boolean(),
})

/** A guest's message that waits for the person. */
export const waitingMessageSchema = z.object({
  id: z.string(),
  text: z.string(),
  status: z.enum(["pending", "sent", "dismissed"]),
  submittedAt: z.number(),
  files: z.array(waitingFileSchema),
})

/** A chat's link, as the person sees it. */
export const sharedChatSchema = z.object({
  shareId: z.string(),
  chatId: z.string(),
  title: z.string(),
  guestName: z.string().nullable(),
  createdAt: z.number(),
  expiresAt: z.number(),
  messages: z.array(waitingMessageSchema),
})

/** A link that was just made, shown once since it holds the token. */
export const guestLinkSchema = z.object({
  url: z.string(),
  reach: z.enum(["connect", "tailscale", "local"]),
  share: sharedChatSchema,
})

/** A guest's message the person sends, with its files in the chat now. */
export const sentMessageSchema = z.object({
  chatId: z.string(),
  text: z.string(),
  guestName: z.string(),
  files: z.array(
    z.object({
      name: z.string(),
      saved: z.string(),
      mime: z.string(),
      size: z.number(),
      isImage: z.boolean(),
    })
  ),
})

export type WaitingMessage = z.infer<typeof waitingMessageSchema>
export type SharedChat = z.infer<typeof sharedChatSchema>
export type GuestLink = z.infer<typeof guestLinkSchema>
export type GuestReach = GuestLink["reach"]
export type SentMessage = z.infer<typeof sentMessageSchema>
