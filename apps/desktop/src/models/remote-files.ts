import { z } from "zod"

/** What T3 Code's apps ask of a checkout's files, and what Rust answers. */

const cwd = z.string().trim().min(1).max(4096)
const path = z.string().min(1).max(4096)
const kind = z.enum(["file", "directory"])

export const listEntriesInputSchema = z.object({
  cwd,
  directoryPath: z.string().max(4096).optional(),
})

export const searchEntriesInputSchema = z.object({
  cwd,
  query: z.string().trim().max(256),
  limit: z.number().int().min(1).max(200),
  kind: kind.optional(),
  imageOnly: z.boolean().optional(),
})

export const readFileInputSchema = z.object({
  cwd,
  relativePath: path,
  allowMissing: z.boolean().optional(),
  encoding: z.literal("base64").optional(),
})

export const writeFileInputSchema = z.object({
  cwd,
  relativePath: path,
  contents: z.string(),
  encoding: z.literal("base64").optional(),
  ifRevisions: z.array(z.string()).optional(),
})

export const entriesSchema = z.object({
  entries: z.array(
    z.object({
      path: z.string().min(1),
      kind,
      isIgnored: z.boolean().optional(),
    })
  ),
  isCut: z.boolean(),
})

export type Entries = z.infer<typeof entriesSchema>

export const contentsSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    path: z.string(),
    text: z.string(),
    size: z.number(),
    isCut: z.boolean(),
  }),
  z.object({
    kind: z.literal("bytes"),
    path: z.string(),
    base64: z.string(),
    size: z.number(),
    isCut: z.boolean(),
  }),
  z.object({ kind: z.literal("binary"), path: z.string() }),
  z.object({ kind: z.literal("missing"), path: z.string() }),
])

export type Contents = z.infer<typeof contentsSchema>

export const writtenSchema = z.object({
  kind: z.enum(["saved", "changed"]),
  path: z.string(),
})
