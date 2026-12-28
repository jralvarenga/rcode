import { describeSchedule } from "@/lib/orchestration/schedule"
import type {
  Workflow,
  WorkflowRun,
  WorkflowStep,
  WorkflowTrigger,
} from "@/models/workflow"

/** `{{input}}`, and `{{steps.<id>}}` for what an earlier step ended with. */
const PLACE = /\{\{\s*(?:(input)|steps\.([\w-]+))\s*\}\}/g

function textOf(step: WorkflowStep): string {
  if (step.kind === "agent") return step.prompt
  return step.kind === "approval" ? (step.message ?? "") : ""
}

/** Fills in what a step's text asks for. What it brings in isn't read again. */
export function fillIn(
  text: string,
  { steps, states, input }: Pick<WorkflowRun, "steps" | "states" | "input">
): string {
  return text.replace(PLACE, (_, isInput: string | undefined, id: string) =>
    isInput
      ? (input ?? "")
      : (states[steps.findIndex((step) => step.id === id)]?.output ?? "")
  )
}

/** A piece of a step's text: words, or a place that is filled in when it runs. */
export type TextPiece =
  | { kind: "text"; text: string }
  | { kind: "input" | "step"; text: string; stepId?: string }

/** Splits a step's text where something is brought in, to show those apart. */
export function splitPlaces(text: string): TextPiece[] {
  const pieces: TextPiece[] = []
  let end = 0
  for (const match of text.matchAll(PLACE)) {
    const [place, isInput, stepId] = match
    if (match.index > end) {
      pieces.push({ kind: "text", text: text.slice(end, match.index) })
    }
    pieces.push(
      isInput
        ? { kind: "input", text: place }
        : { kind: "step", text: place, stepId }
    )
    end = match.index + place.length
  }
  if (end < text.length) pieces.push({ kind: "text", text: text.slice(end) })
  return pieces
}

/** Whether a workflow says where what it's started with goes. */
export function usesInput({ steps }: Pick<Workflow, "steps">): boolean {
  return steps.some((step) =>
    [...textOf(step).matchAll(PLACE)].some(([, isInput]) => isInput)
  )
}

/** Says what is wrong with some steps, before any of them runs. */
export function checkSteps(
  steps: readonly WorkflowStep[],
  workspace: Workflow["workspace"]
): void {
  const earlier = new Set<string>()
  let hasAgent = false
  for (const step of steps) {
    if (earlier.has(step.id)) {
      throw new Error(`Two steps have the id ${JSON.stringify(step.id)}.`)
    }
    for (const [, , id] of textOf(step).matchAll(PLACE)) {
      if (id && !earlier.has(id)) {
        throw new Error(
          `The step ${JSON.stringify(step.id)} uses {{steps.${id}}}, and no step before it has that id.`
        )
      }
    }
    if (step.kind === "script" && workspace === "worktree" && !hasAgent) {
      throw new Error(
        `The worktree is made for the first agent, so the script ${JSON.stringify(step.id)} needs an agent step before it.`
      )
    }
    if (step.kind === "agent") hasAgent = true
    earlier.add(step.id)
  }
}

export function describeTrigger(trigger: WorkflowTrigger): string {
  return trigger.type === "schedule"
    ? describeSchedule(trigger.schedule)
    : "Every new pull request"
}
