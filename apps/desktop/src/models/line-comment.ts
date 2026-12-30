import { z } from "zod"

/** Lines of a diff or file the person picked for an agent, with what they say. */
export const lineCommentSchema = z.object({
  id: z.string(),
  /**
   * Where they were read: `changes`, `file`, `reply:<id>` or a pull request's
   * link. Only that place shows the comment under its lines.
   */
  place: z.string(),
  path: z.string(),
  /** What to call the lines, like `+12 to +15`. */
  label: z.string(),
  /** Empty when the lines are only quoted. */
  text: z.string(),
  /** The lines themselves, each with its `+`, `-` or space in a diff. */
  quote: z.string(),
  /** What the quote is written in, `diff` for a diff. */
  language: z.string(),
  /** Where the first one was, which tells equal lines apart. */
  index: z.number(),
})

export type LineComment = z.infer<typeof lineCommentSchema>
