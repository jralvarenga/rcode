import { z } from "zod"

/**
 * The files this account can send with a comment: none, pictures, pictures and
 * videos, or any.
 */
export const attachesSchema = z.enum(["nothing", "images", "media", "anything"])

export type Attaches = z.infer<typeof attachesSchema>
