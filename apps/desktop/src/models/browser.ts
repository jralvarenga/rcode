import { z } from "zod"

import { MAX_SIDE, MIN_SIDE, viewportPresetIds } from "@/lib/browser/viewport"

const side = z.number().int().min(MIN_SIDE).max(MAX_SIDE)

const viewportSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("fill") }),
  z.object({ mode: z.literal("freeform"), width: side, height: side }),
  z.object({
    mode: z.literal("preset"),
    preset: z.enum(viewportPresetIds),
    isLandscape: z.boolean(),
  }),
])

/** A tab of the built-in browser, as it's kept between launches. */
const savedTabSchema = z.object({
  id: z.string().min(1),
  /** The chat it was opened from, whose agent can use it. */
  chatId: z.string().min(1),
  url: z.string(),
  title: z.string(),
  viewport: viewportSchema,
})

export const savedBrowserSchema = z.object({
  tabs: z.array(savedTabSchema),
  /** The tab each chat's panel shows. */
  current: z.record(z.string(), z.string()),
  /** The pages opened last, the latest first. */
  recent: z.array(z.object({ url: z.string(), title: z.string() })),
})

export type SavedBrowserTab = z.infer<typeof savedTabSchema>
export type SavedBrowser = z.infer<typeof savedBrowserSchema>

/** The hidden page that encodes a tab's recording. */
export const encoderSchema = z.object({
  session: z.string(),
  target: z.string(),
})

export const recordingFileSchema = z.object({
  path: z.string(),
  bytes: z.number(),
})

export type RecordingFile = z.infer<typeof recordingFileSchema>
