import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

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
