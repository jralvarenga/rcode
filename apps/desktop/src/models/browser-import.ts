import { z } from "zod"

/** Why cookies can't be imported from a browser now. */
export const importBlockedSchema = z.enum([
  "unsupportedPlatform",
  "notInstalled",
  "browserRunning",
  "needsFullDiskAccess",
  "needsKeychainApproval",
  "keychainItemMissing",
  "keychainUnavailable",
  "databaseLocked",
  "unknownFormat",
  "unknownSource",
  "unknownProfile",
  "readFailed",
  "browserOff",
])

export type ImportBlocked = z.infer<typeof importBlockedSchema>

/** A browser on this computer, with its profiles, or why it can't be used. */
export const importSourceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  profiles: z.array(z.object({ id: z.string().min(1), name: z.string() })),
  unavailable: importBlockedSchema.optional(),
})

export type ImportSource = z.infer<typeof importSourceSchema>

export const importSourcesSchema = z.array(importSourceSchema)

/** A site a profile has cookies for. Only its name and how many. */
export const importSiteSchema = z.object({
  site: z.string().min(1),
  cookies: z.number().int().nonnegative(),
})

export type ImportSite = z.infer<typeof importSiteSchema>

/** The icons the browser keeps of its sites, as data URLs. */
export const importIconsSchema = z.record(
  z.string(),
  z.string().startsWith("data:image/")
)

const blockedSchema = z.object({
  kind: z.literal("blocked"),
  reason: importBlockedSchema,
})

export const importSitesSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("sites"),
    sites: z.array(importSiteSchema),
    total: z.number().int().nonnegative(),
  }),
  blockedSchema,
])

export type ImportSites = z.infer<typeof importSitesSchema>

export const importOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("imported"),
    imported: z.number().int().nonnegative(),
    /** Those of them that end when the built-in browser closes. */
    temporary: z.number().int().nonnegative(),
    /** Cookies that couldn't be read, or that the browser refused. */
    skipped: z.number().int().nonnegative(),
    skippedSites: z.array(z.string()),
  }),
  blockedSchema,
])

export type ImportOutcome = z.infer<typeof importOutcomeSchema>
