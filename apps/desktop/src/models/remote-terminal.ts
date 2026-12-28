import { z } from "zod"

/** What T3 Code's apps ask of a terminal, and what rcode's shells answer. */

const threadId = z.string().min(1).max(500)
/** Apps choose it, like `term-1`. */
const terminalId = z.string().trim().min(1).max(128)
const cwd = z.string().min(1).max(4096)
const cols = z.number().int().min(1).max(1000)
const rows = z.number().int().min(1).max(500)

const place = { threadId, terminalId }

export const terminalPlaceSchema = z.object(place)
export type TerminalPlace = z.infer<typeof terminalPlaceSchema>

export const terminalOpenSchema = z.object({
  ...place,
  cwd,
  cols: cols.optional(),
  rows: rows.optional(),
})

export const terminalAttachSchema = z.object({
  ...place,
  cwd: cwd.optional(),
  cols: cols.optional(),
  rows: rows.optional(),
  resume: z.boolean().optional(),
  maxHistoryBytes: z.number().int().nonnegative().optional(),
})

const phase = z.enum(["start", "continue", "end", "abort"])

export const terminalWriteSchema = z.object({
  ...place,
  data: z.string().max(65_536),
  bracketedPaste: phase.optional(),
  /** The text has one byte in each of its letters. */
  binary: z.boolean().optional(),
  /** What the app's terminal answers by itself, not something typed. */
  reply: z.boolean().optional(),
})

export const terminalResizeSchema = z.object({ ...place, cols, rows })

export const terminalCloseSchema = z.object({
  threadId,
  terminalId: terminalId.optional(),
})

/** A shell someone started to follow from another device. */
export const followedTerminalSchema = z.object({
  pid: z.number().int().nonnegative(),
  folder: z.string(),
  openedAt: z.number(),
})

/** What a terminal wrote since it was last asked. */
export const terminalTailSchema = z.object({
  data: z.string(),
  /** How much it has written so far, in bytes. */
  sequence: z.number().int().nonnegative(),
  /** Whether `data` starts over, instead of going on from what was read. */
  isWhole: z.boolean(),
  /** How often it was cleared. */
  clears: z.number().int().nonnegative(),
  cols: z.number().int(),
  rows: z.number().int(),
  exitCode: z.number().int().nullable(),
})

export type TerminalTail = z.infer<typeof terminalTailSchema>

/** Says that a terminal has something new for who follows it. */
export const terminalNewsSchema = z.object({ id: z.string() })
