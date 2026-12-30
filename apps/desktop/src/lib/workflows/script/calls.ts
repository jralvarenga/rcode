import { z } from "zod"

import { projectOf, target, title } from "@/lib/orchestration/tool"
import { stepAt } from "@/lib/workflows/engine"
import { accessSchema } from "@/models/history"
import {
  MAX_RETRIES,
  type ScriptBatch,
  type ScriptCall,
  type WorkflowRun,
  type WorkflowStep,
} from "@/models/workflow"

const retries = z.number().int().min(0).max(MAX_RETRIES).default(0)
const question = z.object({
  title,
  message: z.string().max(20_000).optional(),
})
const choices = z.array(title).min(2).max(8)
const agentOptions = target.extend({
  title: title.optional(),
  prompt: z.string().min(1).max(20_000),
  access: accessSchema.optional(),
  retries,
  returns: z.unknown().optional(),
})

type ResultSchema =
  | { type: "string" | "number" | "boolean" | "null" }
  | { type: "array"; items: ResultSchema }
  | { type: "object"; properties: Record<string, ResultSchema> }

function resultSchema(depth = 0): z.ZodType<ResultSchema> {
  const primitive = z.object({
    type: z.enum(["string", "number", "boolean", "null"]),
  })
  if (depth >= 8) return primitive
  return z.union([
    primitive,
    z.object({
      type: z.literal("array"),
      items: z.lazy(() => resultSchema(depth + 1)),
    }),
    z.object({
      type: z.literal("object"),
      properties: z.record(
        z.string(),
        z.lazy(() => resultSchema(depth + 1))
      ),
    }),
  ])
}

function validateResult(
  value: unknown,
  schema: ResultSchema,
  path = "result"
): void {
  switch (schema.type) {
    case "object":
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [key, child] of Object.entries(schema.properties)) {
          validateResult(
            Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined,
            child,
            `${path}.${key}`
          )
        }
        return
      }
      break
    case "array":
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          validateResult(item, schema.items, `${path}[${index}]`)
        })
        return
      }
      break
    case "null":
      if (value === null) return
      break
    default:
      if (
        typeof value === schema.type &&
        (typeof value !== "number" || Number.isFinite(value))
      )
        return
  }
  throw new Error(`The agent's ${path} must be ${schema.type}.`)
}

export function agentResultSchema(
  run: WorkflowRun,
  name: string
): ResultSchema | undefined {
  const call = run.script?.batches
    .at(-1)
    ?.calls.find((one) => one.name === name)
  if (call?.kind !== "agent") return undefined
  const { returns } = agentOptions.parse(JSON.parse(call.args))
  return returns === undefined ? undefined : resultSchema().parse(returns)
}

export function checkAgentResult(output: string, schema: ResultSchema): string {
  let value: unknown
  try {
    value = JSON.parse(output)
  } catch {
    throw new Error(
      "The agent must answer with JSON matching the result schema."
    )
  }
  validateResult(value, schema)
  return JSON.stringify(value)
}

/** Resolves a whole batch before anything in it can run. */
export async function planBatch(
  run: WorkflowRun,
  calls: ScriptCall[]
): Promise<WorkflowRun> {
  const script = run.script
  if (!script) return run
  if (calls.length > 1 && calls.some(({ kind }) => kind === "stop")) {
    throw new Error("Call stop on its own after the other calls have finished.")
  }
  const groups = await Promise.all(
    calls.map((call) => toSteps(run, script, call))
  )
  const steps = groups.flat()
  return {
    ...run,
    script: { ...script, batches: [...script.batches, { calls }] },
    steps: [...run.steps, ...steps],
    states: [
      ...run.states,
      ...steps.map(() => ({ status: "pending" as const, attempts: 0 })),
    ],
  }
}

async function toSteps(
  run: WorkflowRun,
  script: NonNullable<WorkflowRun["script"]>,
  { name: id, kind, args }: ScriptCall
): Promise<WorkflowStep[]> {
  const value: unknown = JSON.parse(args)
  switch (kind) {
    case "agent": {
      const { chooseAccess, chooseModel } = await import(
        "@/lib/orchestration/targets"
      )
      const options = agentOptions.parse(value)
      const access = chooseAccess(options.access ?? "ask", script.access)
      const returns =
        options.returns === undefined
          ? undefined
          : resultSchema().parse(options.returns)
      const model = await chooseModel(options, script, run.folder)
      return [
        {
          ...model,
          id,
          title: options.title ?? id,
          kind,
          prompt: options.prompt,
          access,
          retries: options.retries,
          resultSchema: returns && JSON.stringify(returns),
        },
      ]
    }
    case "script": {
      const options = z
        .object({ script: title, title: title.optional(), retries })
        .parse(value)
      const approvalId = script.access === "full" ? undefined : `@approve:${id}`
      if (approvalId && options.retries)
        throw new Error(
          "A project script that requires approval cannot retry automatically."
        )
      const project = projectOf(run.folder)
      const saved = project?.scripts?.find(
        (one) =>
          one.id === options.script ||
          one.formerIds?.includes(options.script) ||
          one.name.toLowerCase() === options.script.toLowerCase()
      )
      if (!project || !saved || saved.isPending) {
        throw new Error(
          `The project has no allowed script named "${options.script}".`
        )
      }
      const step: WorkflowStep = {
        id,
        title: options.title ?? saved.name,
        kind,
        projectId: project.id,
        scriptId: saved.id,
        retries: options.retries,
        expectedCommand: saved.command,
        approvalId,
      }
      return approvalId
        ? [
            {
              id: approvalId,
              title: `Run ${step.title}?`,
              kind: "approval",
              command: saved.command,
            },
            step,
          ]
        : [step]
    }
    case "approve":
      return [{ ...question.parse(value), id, kind: "approval" }]
    case "ask": {
      const options = question.extend({ choices }).parse(value)
      if (new Set(options.choices).size !== options.choices.length) {
        throw new Error("Question choices must be different.")
      }
      return [{ ...options, id, kind: "approval" }]
    }
    case "wait":
      return [
        {
          id,
          title: id,
          kind,
          minutes: z.number().min(1).max(43_200).parse(value),
        },
      ]
    case "title":
    case "stop":
      return [{ id, title: title.parse(value), kind: "checkpoint" }]
    default:
      return [{ id, title: id, kind: "checkpoint" }]
  }
}

/** Results become visible to the interpreter together, in call order. */
export function batchResults(
  run: WorkflowRun,
  batch: ScriptBatch
): string[] | undefined {
  const results: string[] = []
  for (const call of batch.calls) {
    const at = stepAt(run, call.name)
    if (at?.state.status !== "completed") return undefined
    const output = at.state.output ?? ""
    switch (call.kind) {
      case "step":
        results.push(output)
        break
      case "agent":
        results.push(
          agentResultSchema(run, call.name) ? output : JSON.stringify(output)
        )
        break
      case "script":
      case "ask":
      case "approve":
        results.push(JSON.stringify(output))
        break
      default:
        results.push("null")
    }
  }
  return results
}
