import { useProjectStore } from "@/lib/projects/store"
import type { WorkflowStep } from "@/models/workflow"

type SavedScript = { name: string; command: string }

/**
 * The project's script a step runs, as it's saved now, or `undefined` for other
 * steps and one that is gone.
 */
export function useStepScript(
  step: WorkflowStep | undefined
): SavedScript | undefined {
  return useProjectStore(({ projects }) =>
    step?.kind === "script"
      ? projects
          .find(({ id }) => id === step.projectId)
          ?.scripts?.find(
            ({ id, formerIds }) =>
              id === step.scriptId || formerIds?.includes(step.scriptId)
          )
      : undefined
  )
}
