import { z } from "zod"

/** What passes between the page and the server that devices connect to. */
export const remoteEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("opened"),
    id: z.number(),
    canOperate: z.boolean(),
    canUseTerminals: z.boolean(),
  }),
  z.object({ type: z.literal("closed"), id: z.number() }),
  z.object({ type: z.literal("message"), id: z.number(), text: z.string() }),
  /**
   * Another computer, a webhook or an outside agent asks something, and
   * waits for the answer. Rust sets `from` by the route it came through.
   */
  z.object({
    type: z.literal("asked"),
    id: z.number(),
    from: z.enum(["computer", "hook", "outside"]),
    method: z.string(),
    payload: z.unknown(),
  }),
  /** Sent under its own name, for Settings. */
  z.object({ type: z.literal("changed") }),
])

export type RemoteEvent = z.infer<typeof remoteEventSchema>

/** What the server already told a device before it connected. */
export const remoteHostSchema = z.object({
  environment: z.record(z.string(), z.unknown()),
  auth: z.record(z.string(), z.unknown()),
  home: z.string(),
})

export type RemoteHost = z.infer<typeof remoteHostSchema>

const addressKindSchema = z.enum(["tailscale", "local"])

export const remoteDeviceSchema = z.object({
  id: z.string(),
  label: z.string(),
  deviceType: z.string(),
  os: z.string().nullable(),
  canOperate: z.boolean(),
  canUseTerminals: z.boolean(),
  createdAt: z.number(),
  lastSeenAt: z.number(),
  isConnected: z.boolean(),
  /** Whether it's another rcode, not one of T3 Code's apps. */
  isComputer: z.boolean(),
  /** Whether it's a browser that uses rcode itself. Older servers don't say. */
  isBrowser: z.boolean().default(false),
})

export const remoteStatusSchema = z.object({
  isEnabled: z.boolean(),
  isRunning: z.boolean(),
  name: z.string(),
  port: z.number(),
  /** Whether another app took the port paired devices know. */
  hasMoved: z.boolean(),
  addresses: z.array(
    z.object({ address: z.string(), kind: addressKindSchema })
  ),
  devices: z.array(remoteDeviceSchema),
})

export const remotePairingSchema = z.object({
  code: z.string(),
  expiresAt: z.number(),
  links: z.array(
    z.object({
      kind: addressKindSchema,
      host: z.string(),
      url: z.string(),
      qrPath: z.string(),
      qrSize: z.number(),
    })
  ),
})

export type RemoteDevice = z.infer<typeof remoteDeviceSchema>
export type RemoteStatus = z.infer<typeof remoteStatusSchema>
export type RemotePairing = z.infer<typeof remotePairingSchema>

/** The ends of a chat that wasn't opened, as the database has them. */
export const chatHeadsSchema = z.array(
  z.object({
    chatId: z.string(),
    createdAt: z.number().nullable(),
    turnId: z.string().nullable(),
    startedAt: z.number().nullable(),
    endedAt: z.number().nullable(),
    model: z.string().nullable(),
    effort: z.string().nullable(),
    access: z.enum(["ask", "edits", "full"]).nullable().catch(null),
  })
)

export type ChatHead = z.infer<typeof chatHeadsSchema>[number]

/** How T3 Connect is doing, as `Phase` in Rust says it. */
const connectPhaseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("off") }),
  z.object({
    kind: z.literal("signingIn"),
    url: z.string(),
    /** What to type there, when the sign-in isn't in this browser. */
    code: z.string().nullable(),
  }),
  z.object({ kind: z.literal("settingUp") }),
  z.object({ kind: z.literal("connecting") }),
  z.object({ kind: z.literal("online") }),
  z.object({ kind: z.literal("retrying"), reason: z.string() }),
  z.object({
    kind: z.literal("stopped"),
    reason: z.string(),
    needsSignIn: z.boolean(),
  }),
])

export const connectStatusSchema = z.object({
  isOn: z.boolean(),
  account: z.string().nullable(),
  phase: connectPhaseSchema,
  /** The apps that came through it lately. */
  apps: z.array(
    z.object({
      label: z.string(),
      deviceType: z.string(),
      os: z.string().nullable(),
      isConnected: z.boolean(),
    })
  ),
  /** Whether agent activity goes to the phones of the account. */
  phoneNotifications: z.boolean(),
  /** Where T3's relay takes requests to workflows' webhooks. */
  hookBase: z.string().nullable(),
})

export type ConnectPhase = z.infer<typeof connectPhaseSchema>
export type ConnectStatus = z.infer<typeof connectStatusSchema>
