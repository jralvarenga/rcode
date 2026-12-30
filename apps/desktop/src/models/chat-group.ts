import { z } from "zod"

import { projectColors } from "@/models/project"

/** The longest name a group can have, as in T3 Code. */
export const GROUP_NAME_LENGTH = 80

/**
 * A named group of chats in the sidebar, after T3 Code's thread groups. Its
 * chats keep its id, so deleting it never touches them. Its id is one T3 Code's
 * apps accept, since they join groups by id.
 */
export const chatGroupSchema = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  name: z.string().min(1).max(GROUP_NAME_LENGTH),
  /** The tint of its heading, from the project colors. */
  color: z.enum(projectColors).optional().catch(undefined),
  /** Where it goes among the groups: the lowest first. */
  order: z.number(),
  createdAt: z.number(),
})

export type ChatGroup = z.infer<typeof chatGroupSchema>
