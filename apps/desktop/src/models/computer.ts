import { z } from "zod"

import { agentIdSchema } from "@/models/agents/connection"

/** Another computer with rcode that this one paired with (FR-RM-3). */
export const computerSchema = z.object({
  id: z.string(),
  name: z.string(),
  address: z.string(),
  addedAt: z.number(),
  sshHost: z.string().optional(),
})

export type Computer = z.infer<typeof computerSchema>

/** Where a repository's work stands, packed for a computer that has it too. */
export const workSchema = z.object({
  repository: z.string().nullable(),
  branch: z.string().nullable(),
  head: z.string(),
  /** A commit with what wasn't committed. */
  changes: z.string().nullable(),
  /** The commits the remote doesn't have, in Base64. */
  bundle: z.string().nullable(),
})

export type Work = z.infer<typeof workSchema>

/** What another computer can do, for the agent that picks one. */
export const computerDetailsSchema = z.object({
  projects: z.array(
    z.object({ name: z.string(), repository: z.string().nullable() })
  ),
  providers: z.array(
    z.object({
      provider: agentIdSchema,
      problem: z.string().optional(),
      models: z.array(
        z.object({
          model: z.string(),
          name: z.string(),
          efforts: z.array(z.string()),
        })
      ),
    })
  ),
})

export type ComputerDetails = z.infer<typeof computerDetailsSchema>

/** The other computer that a chat has to do with, by the name it had then. */
export const computerRefSchema = z.object({ id: z.string(), name: z.string() })

export type ComputerRef = z.infer<typeof computerRefSchema>

/** Where a chat went on. */
export const movedToSchema = computerRefSchema.extend({
  /** Its id there, which is another one when that computer had this one. */
  chatId: z.string(),
})

export type MovedTo = z.infer<typeof movedToSchema>

/** A task whose agent works on another computer, in a chat with the same id. */
export const awayTaskSchema = z.object({
  computer: computerRefSchema,
  /** Whether it works on this chat's commits, in a checkout of its own. */
  takesWork: z.boolean(),
  /** The commit it started from, once it got them. */
  head: z.string().optional(),
  /** The reply whose commits were brought here last. */
  collectedTurnId: z.string().optional(),
  /** Whether rcode committed what it left uncommitted, to bring it here. */
  isCommitted: z.boolean().optional(),
  /** Why its commits aren't here. */
  problem: z.string().optional(),
})

export type AwayTask = z.infer<typeof awayTaskSchema>

/** Who handed a chat its task, when that was an agent on another computer. */
export const askedFromSchema = z.object({
  computerName: z.string(),
  title: z.string(),
})

export type AskedFrom = z.infer<typeof askedFromSchema>

/** Where a chat was before it moved here. */
export const movedFromSchema = z.object({
  computerName: z.string(),
  /** The trip it came with, to tell whether it got here. */
  moveId: z.string(),
  /** The folder it worked in there, which its messages name. */
  folder: z.string().optional(),
})

export type MovedFrom = z.infer<typeof movedFromSchema>

/** A file of a chat on its way to another computer. */
export const sentFileSchema = z.object({
  /** The attachment it belongs to. */
  id: z.string(),
  /** Its content in Base64. */
  data: z.string(),
})

export type SentFile = z.infer<typeof sentFileSchema>

/** Telemetry used to compare machines for the next project chat. */
export const computerCapacitySchema = z.object({
  cpuCount: z.number().int().nonnegative(),
  cpuUtilization: z.number(),
  availableMemoryBytes: z.number().nonnegative(),
  totalMemoryBytes: z.number().nonnegative(),
  alwaysOn: z.boolean().nullable(),
})
export type ComputerCapacity = z.infer<typeof computerCapacitySchema>

export const projectPlaceSchema = z.object({
  repository: z.string(),
  folderName: z.string(),
})
export type ProjectPlace = z.infer<typeof projectPlaceSchema>
