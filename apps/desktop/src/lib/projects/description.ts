import { queryOptions } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import type { Project } from "@/models/project"

const descriptionSchema = z.object({
  path: z.string(),
  /** `null` when the file doesn't exist yet. */
  text: z.string().nullable(),
  modifiedAt: z.number().nullable(),
  /** Other files that could describe the project, when it has none. */
  candidates: z.array(z.string()),
})

export type Description = z.infer<typeof descriptionSchema>
/** What says where a project's description is. */
export type Described = Pick<Project, "folders" | "description">

/** Reads the Markdown file that describes a project. */
export async function readDescription({
  folders,
  description,
}: Described): Promise<Description> {
  if (!isTauri()) {
    const path = `${folders[0]}/PROJECT.md`
    return { path, text: null, modifiedAt: null, candidates: [] }
  }
  const args = { folders, path: description ?? null }
  return callDesktop("project_description", args, descriptionSchema)
}

export function descriptionOptions({ folders, description }: Described) {
  return queryOptions({
    queryKey: ["project-description", folders, description],
    queryFn: () => readDescription({ folders, description }),
    // Agents and other editors change it too.
    staleTime: 0,
  })
}

/** Where a project's description is, if it has any. */
export async function findDescription(
  project: Described
): Promise<string | undefined> {
  const { path, text } = await readDescription(project)
  return text?.trim() ? path : undefined
}

/**
 * Saves the description, unless the file no longer holds `expected`. That is
 * `null` for a file that isn't there yet.
 */
export async function saveDescription(
  project: Described,
  path: string,
  text: string,
  expected: string | null
): Promise<void> {
  const args = { folders: project.folders, path, text, expected }
  const saved = await callDesktop(
    "save_project_description",
    args,
    descriptionSchema
  )
  queryClient.setQueryData(descriptionOptions(project).queryKey, saved)
}
