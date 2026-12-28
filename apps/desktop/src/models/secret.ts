import { z } from "zod"

/** One value a card asks for. */
export type SecretField = {
  /** What its file is called in the answer. */
  name: string
  label: string
  placeholder?: string
  /** Shows what is typed, such as an email. */
  isVisible?: boolean
  /** Can be left empty. */
  isOptional?: boolean
}

/**
 * What an agent asks for in a private card (FR-AG-7). It's saved with its chat
 * and never holds what was typed.
 */
export type SecretRequest = {
  type: "secret"
  id: string
  /** The reply that asked. */
  turnId: string
  label: string
  reason: string
  /** The page to get it from. */
  url?: string
  fields: SecretField[]
  /** Whether it asked for one value, and gets one file instead of a list. */
  isSingle: boolean
}

export const secretRequestSchema = z.object({
  type: z.literal("secret"),
  id: z.string(),
  turnId: z.string(),
  label: z.string(),
  reason: z.string(),
  url: z.string().optional(),
  fields: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      placeholder: z.string().optional(),
      isVisible: z.boolean().optional(),
      isOptional: z.boolean().optional(),
    })
  ),
  isSingle: z.boolean(),
}) satisfies z.ZodType<SecretRequest>
