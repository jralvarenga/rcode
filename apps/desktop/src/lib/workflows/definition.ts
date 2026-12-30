import { describeSchedule } from "@/lib/orchestration/schedule"
import { frame, untrustedNote } from "@/lib/workflows/webhook"
import type {
  Workflow,
  WorkflowRun,
  WorkflowStep,
  WorkflowTrigger,
} from "@/models/workflow"

/**
 * `{{input}}`, `{{steps.<id>}}` for what an earlier step ended with, and
 * `{{body.<path>}}`, `{{headers.<name>}}` or `{{query.<name>}}` for one value
 * of the webhook's request that started the run.
 */
const PLACE =
  /\{\{\s*(?:(input)|steps\.([\w-]+)|((?:body|headers|query)(?:\.[^\s{}.]+)*))\s*\}\}/g

function textOf(step: WorkflowStep): string {
  if (step.kind === "agent") return step.prompt
  return step.kind === "approval" ? (step.message ?? "") : ""
}

type Filled = Pick<WorkflowRun, "steps" | "states" | "input" | "hook">

/**
 * Fills in what a step's text asks for. What it brings in isn't read again.
 * In an agent's prompt (`isPrompt`), what came from a webhook is framed and
 * said to be untrusted. Request places stay empty in runs a webhook didn't
 * start.
 */
export function fillIn(
  text: string,
  { steps, states, input, hook }: Filled,
  { isPrompt = false }: { isPrompt?: boolean } = {}
): string {
  let isFramed = false
  const untrusted = (value: string | undefined): string => {
    if (!value || !hook || !isPrompt) return value ?? ""
    isFramed = true
    return frame(value, hook.tag)
  }
  const filled = text.replace(
    PLACE,
    (
      _,
      isInput: string | undefined,
      id: string | undefined,
      place: string | undefined
    ) => {
      if (isInput) return hook ? untrusted(hook.values.input) : (input ?? "")
      if (place) return untrusted(hook?.values[place])
      return states[steps.findIndex((step) => step.id === id)]?.output ?? ""
    }
  )
  return isFramed && hook ? `${filled}\n\n${untrustedNote(hook.tag)}` : filled
}

/** A piece of a step's text: words, or a place that is filled in when it runs. */
export type TextPiece =
  | { kind: "text"; text: string }
  | { kind: "input"; text: string }
  | { kind: "step"; text: string; stepId: string }
  | { kind: "request"; text: string; place: string }

/** Splits a step's text where something is brought in, to show those apart. */
export function splitPlaces(text: string): TextPiece[] {
  const pieces: TextPiece[] = []
  let end = 0
  for (const match of text.matchAll(PLACE)) {
    const [whole, isInput, stepId, place] = match
    if (match.index > end) {
      pieces.push({ kind: "text", text: text.slice(end, match.index) })
    }
    pieces.push(
      isInput
        ? { kind: "input", text: whole }
        : place
          ? { kind: "request", text: whole, place }
          : { kind: "step", text: whole, stepId: stepId ?? "" }
    )
    end = match.index + whole.length
  }
  if (end < text.length) pieces.push({ kind: "text", text: text.slice(end) })
  return pieces
}

/**
 * The places of a webhook's request that some steps use, `input` included,
 * so a run keeps only those.
 */
export function requestPlaces(steps: readonly WorkflowStep[]): string[] {
  const places = steps.flatMap((step) =>
    [...textOf(step).matchAll(PLACE)].flatMap(([, isInput, , place]) =>
      isInput ? ["input"] : place ? [place] : []
    )
  )
  return [...new Set(places)]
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

/** What starts a workflow, in words. Never a webhook's address. */
export function describeTrigger(trigger: WorkflowTrigger): string {
  switch (trigger.type) {
    case "schedule":
      return describeSchedule(trigger.schedule)
    case "pullRequest":
      return "Every new pull request"
    case "webhook":
      return `Webhook “${trigger.name}”`
  }
}
