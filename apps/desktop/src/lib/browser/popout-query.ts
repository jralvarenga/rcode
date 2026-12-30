import { z } from "zod"

/** What the small window's page is told, in its address. */
export const popoutSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("browser"),
    session: z.string().min(1),
    computer: z.string().optional(),
    title: z.string(),
    from: z.string().optional(),
  }),
  z.object({
    kind: z.literal("device"),
    platform: z.enum(["ios", "android"]),
    id: z.string().min(1),
    title: z.string(),
    from: z.string().optional(),
  }),
])

export type Popout = z.infer<typeof popoutSchema>
