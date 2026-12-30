import { z } from "zod"

import { parseRepository } from "@/lib/projects/repository"
import { projectIconSchema } from "@/models/project"

/** Where one of a project's folders comes from, on any computer. */
export const projectRemoteSchema = z.object({
  // As git takes it, since someone can write `owner/name` by hand.
  url: z.string().transform((text, context) => {
    const url = parseRepository(text)?.url
    if (url) return url
    context.addIssue({ code: "custom", message: "It isn’t a repository." })
    return z.NEVER
  }),
  /** The folder's place in the repository, when it isn't all of it. */
  path: z
    .string()
    .nullish()
    .refine((path) => !path || isInside(path)),
})

export type ProjectRemote = z.infer<typeof projectRemoteSchema>

/** A project as `settings.json` has it: no folders, only their remotes. */
export const syncedProjectSchema = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  name: z.string().trim().min(1).max(500),
  icon: projectIconSchema,
  repositories: z.array(projectRemoteSchema).min(1),
  scripts: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string(),
        command: z.string(),
        runsInWorktrees: z.boolean().optional(),
        /** The script of `rcode.json` it was imported from. */
        fromFile: z.string().optional(),
      })
    )
    .optional(),
  /**
   * What the project changes of each computer's settings, without access.
   * Read key by key, so a newer rcode's keys stay (FR-PR-6).
   */
  settings: z.record(z.string(), z.unknown()).optional(),
})

export type SyncedProject = z.infer<typeof syncedProjectSchema>

/** Which project here an entry is, by the entry's id. */
export const linkedProjectsSchema = z.record(
  z.string(),
  z.object({
    projectId: z.string(),
    /** Its folders last time, with the key of their remote. */
    folders: z.record(z.string(), z.string()),
  })
)

export type LinkedProjects = z.infer<typeof linkedProjectsSchema>

function isInside(path: string): boolean {
  return (
    !/^[/\\]|^[a-z]:|\\/i.test(path) &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  )
}
