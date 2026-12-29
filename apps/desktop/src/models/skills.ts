import { z } from "zod"

import { agentIdSchema } from "@/models/agents/connection"

/** Where a skill comes from, as `settings.json` has it under its name. */
export const syncedSkillSchema = z.object({
  description: z.string(),
  /** The address of the repository. */
  source: z.string().min(1),
  /** The version, so every computer has the same files. */
  commit: z.string().regex(/^[0-9a-f]{40,64}$/),
})

export type SyncedSkill = z.infer<typeof syncedSkillSchema>
export type SyncedSkills = Record<string, SyncedSkill>

const skillSchema = syncedSkillSchema.extend({
  name: z.string(),
  /**
   * `waiting` and `updateWaiting` came from another computer, and are only
   * installed once the person allows them here.
   */
  status: z.enum([
    "installed",
    "changed",
    "missing",
    "waiting",
    "updateWaiting",
  ]),
  agents: z.array(agentIdSchema),
})

const foundSkillSchema = z.object({
  name: z.string(),
  description: z.string(),
  folder: z.string(),
  agents: z.array(agentIdSchema),
})

export const skillsSchema = z.object({
  /** The ones rcode added, by name. */
  skills: z.array(skillSchema),
  /** The ones that got here some other way. */
  found: z.array(foundSkillSchema),
  /** The agents installed on this computer. */
  agents: z.array(agentIdSchema),
})

export const skillSourceSchema = z.object({
  commit: z.string(),
  skills: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      /** Its `SKILL.md`, to read before it's installed. */
      text: z.string(),
      /** Whether the text or the files go on after what is here. */
      isCut: z.boolean(),
      /** The other files that come with it. */
      files: z.array(z.string()),
      /** Whether it's installed from this repository. */
      isAdded: z.boolean(),
      /** The other repository that rcode's skill with this name is from. */
      addedFrom: z.string().nullable(),
      /** Whether there is one with this name that rcode didn't add. */
      isTaken: z.boolean(),
    })
  ),
})

export type Skills = z.infer<typeof skillsSchema>
export type Skill = z.infer<typeof skillSchema>
export type FoundSkill = z.infer<typeof foundSkillSchema>
export type SkillSource = z.infer<typeof skillSourceSchema>
export type OfferedSkill = SkillSource["skills"][number]
