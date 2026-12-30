import { z } from "zod"

export const platformSchema = z.enum(["ios", "android"])
export type Platform = z.infer<typeof platformSchema>

export const deviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  runtime: z.string().nullable(),
  status: z.enum(["stopped", "starting", "running", "unauthorized", "offline"]),
  physical: z.boolean().default(false),
})
export type Device = z.infer<typeof deviceSchema>

export type ListedDevice = Device & { platform: Platform }

export const hubStatusSchema = z.object({
  isInstalled: z.boolean(),
  version: z.string(),
})

/** Something on a device's screen. Places and sizes go from 0 to 1. */
export const elementSchema = z.object({
  role: z.string(),
  label: z.string(),
  value: z.string(),
  id: z.string(),
  isEnabled: z.boolean(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})
export type DeviceElement = z.infer<typeof elementSchema>

export const screenSchema = z.object({
  elements: z.array(elementSchema),
  isCut: z.boolean(),
})

/** The buttons a device takes. Each platform refuses the ones it lacks. */
export const deviceButtons = [
  "home",
  "back",
  "recents",
  "lock",
  "enter",
  "backspace",
  "delete",
  "tab",
  "escape",
  "up",
  "down",
  "left",
  "right",
] as const
export type DeviceButton = (typeof deviceButtons)[number]

/** What the person does on a live screen, as it happens. */
export type DeviceInput =
  | { kind: "touch"; phase: "begin" | "move" | "end"; x: number; y: number }
  | { kind: "press"; button: DeviceButton }
  | { kind: "text"; text: string }

/** One whole thing done to a device. */
export type DeviceAction =
  | { kind: "tap"; x: number; y: number; holdMs: number }
  | {
      kind: "swipe"
      x: number
      y: number
      toX: number
      toY: number
      durationMs: number
    }
  | { kind: "type"; text: string; submit: boolean }
  | { kind: "press"; button: DeviceButton }
  | { kind: "launch"; app: string; restart: boolean }
  | { kind: "open"; url: string }
