import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { useProjectFiles } from "@/lib/projects/project-file"
import { saveProject, useProjectStore } from "@/lib/projects/store"
import type { Project } from "@/models/project"
import type { FileScript } from "@/models/project-file"

const scriptResult = z.object({
  output: z.string(),
  success: z.boolean(),
  timedOut: z.boolean(),
})

export type ScriptResult = z.infer<typeof scriptResult>

interface ScriptRun {
  projectId: string
  scriptId: string
  expectedCommand?: string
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

type Script = NonNullable<Project["scripts"]>[number]

/** How a script of `rcode.json` stands in a project. */
export type FileScriptState = "new" | "imported" | "changed"

/**
 * Whether a script of `rcode.json` was imported, and still as the file has
 * it. One whose command changed in the file has to be imported again.
 */
export function fileScriptState(
  project: Pick<Project, "scripts">,
  script: FileScript
): FileScriptState {
  const own = project.scripts?.find(({ fromFile }) => fromFile === script.name)
  if (!own) return "new"
  const isSame =
    own.command === script.command &&
    Boolean(own.runsInWorktrees) === Boolean(script.runsInWorktrees)
  return isSame ? "imported" : "changed"
}

interface ImportedScript {
  projectId: string
  /** The script as the person read it. */
  script: FileScript
}

/**
 * Saves a script of `rcode.json` in the project, as the person read it, so
 * it can run. Imported again, it keeps its id and takes the new command.
 */
export async function importScript({
  projectId,
  script,
}: ImportedScript): Promise<void> {
  const project = useProjectStore
    .getState()
    .projects.find(({ id }) => id === projectId)
  if (!project) throw new Error("This project was removed.")
  const root = project.folders[0] ?? ""
  const state = useProjectFiles.getState().files[root]
  const current =
    state?.status === "read"
      ? state.file.scripts?.find(({ name }) => name === script.name)
      : undefined
  // The file can change while it's read.
  if (
    current?.command !== script.command ||
    Boolean(current.runsInWorktrees) !== Boolean(script.runsInWorktrees)
  ) {
    throw new Error("It changed in rcode.json meanwhile. Read it again first.")
  }
  const imported: Omit<Script, "id"> = {
    name: script.name,
    command: script.command,
    runsInWorktrees: script.runsInWorktrees || undefined,
    fromFile: script.name,
  }
  const scripts = project.scripts ?? []
  const own = scripts.find(({ fromFile }) => fromFile === script.name)
  await saveProject({
    ...project,
    scripts: own
      ? scripts.map((other) =>
          other === own ? { ...own, ...imported, isPending: undefined } : other
        )
      : [...scripts, { id: crypto.randomUUID(), ...imported }],
  })
}
