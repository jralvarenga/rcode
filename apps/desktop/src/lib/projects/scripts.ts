import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { saveProject, useProjectStore } from "@/lib/projects/store"
import type { Project } from "@/models/project"

const scriptResult = z.object({
  output: z.string(),
  success: z.boolean(),
  timedOut: z.boolean(),
})

export type ScriptResult = z.infer<typeof scriptResult>

interface ScriptRun {
  projectId: string
  scriptId: string
  /** The project's folder. */
  projectFolder: string
  /** Where it runs: that folder, or the same place in a worktree of it. */
  folder: string
}

/** Runs a script saved in a project and waits for it to stop. */
export function runScript(run: ScriptRun): Promise<ScriptResult> {
  return callDesktop("run_workspace_script", { ...run }, scriptResult)
}

interface AllowedScript {
  projectId: string
  /** The script as the person read it. */
  script: NonNullable<Project["scripts"]>[number]
}

/** Lets a script that came with the synced settings run on this computer. */
export async function allowScript({
  projectId,
  script,
}: AllowedScript): Promise<void> {
  const project = useProjectStore
    .getState()
    .projects.find(({ id }) => id === projectId)
  // A sync can bring another command while this one is read.
  if (!project?.scripts?.includes(script)) {
    throw new Error("It changed meanwhile. Read it again first.")
  }
  await saveProject({
    ...project,
    scripts: project.scripts.map((other) =>
      other === script ? { ...script, isPending: undefined } : other
    ),
  })
}
