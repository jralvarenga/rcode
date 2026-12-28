import { useState } from "react"

import { pickShown, type Shown } from "@/lib/workflows/describe"
import { useWorkflowStore } from "@/lib/workflows/store"

type Choice = { run?: string; workflow?: string }

/**
 * The run or workflow beside the list. Without a choice, the first one picked
 * stays: once it's approved, the next one that waits must not take its place
 * under the pointer.
 */
export function useShown(
  chosen: Choice
): (Shown & { isChosen: boolean }) | undefined {
  const { workflows, runs } = useWorkflowStore()
  const [kept, setKept] = useState<Choice>({})
  const shown = pickShown({ workflows, runs }, chosen)
  if (!shown || shown.isChosen) return shown

  const still = pickShown({ workflows, runs }, kept) ?? shown
  if (!still.isChosen) {
    setKept(
      still.kind === "run"
        ? { run: still.run.id }
        : { workflow: still.workflow.id }
    )
  }
  return { ...still, isChosen: false }
}
