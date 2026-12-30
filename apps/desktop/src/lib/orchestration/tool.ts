import { z } from "zod"

import type { Choice } from "@/lib/orchestration/targets"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { isInWorkflow } from "@/lib/workflows/store"
import { agentIdSchema } from "@/models/agents/connection"
import type { Conversation } from "@/models/chat"

// What the tools of every file share.

export const id = z.string().min(1).max(100)
export const title = z.string().trim().min(1).max(120)
export const text = z.string().trim().min(1).max(100_000)
export const access = z.enum(["ask", "edits", "full"])
export const target = z
  .object({
    provider: agentIdSchema
      .optional()
      .describe("`openai` is Codex and `claude` is Claude Code."),
    model: z.string().optional().describe("A model id of that provider."),
    effort: z.string().optional().describe("One of that model's efforts."),
  })
  .describe(
    "Who does it, from orchestrator_capabilities. Your own provider and model when left out."
  )
export const project = z
  .string()
  .describe("A project's name, id or folder. Yours when left out.")

/** The chat that calls a tool, its latest message and what it may do. */
export type Caller = {
  chat: Conversation
  turnId: string | undefined
  /** The last message the person sent, not a watch, a schedule or an agent. */
  askedId: string | undefined
  own: Choice
  /** Aborts once the agent no longer waits for the answer. */
  signal?: AbortSignal
}

export type AgentTool = {
  name: string
  description: string
  schema: z.ZodType
  /** Whether it changes nothing, so an agent never has to ask to use it. */
  isReadOnly: boolean
  /** Whether agents that look tools up have it from the start. */
  isAlwaysLoaded?: boolean
  run: (input: unknown, caller: Caller) => Promise<unknown>
}

export function tool<Schema extends z.ZodType>(
  definition: Omit<AgentTool, "schema" | "run" | "isReadOnly"> & {
    schema: Schema
    isReadOnly?: boolean
    run: (input: z.output<Schema>, caller: Caller) => Promise<unknown>
  }
): AgentTool {
  const { schema, run, isReadOnly = false } = definition
  return {
    ...definition,
    isReadOnly,
    run: (input, caller) => {
      const parsed = schema.safeParse(input)
      if (!parsed.success) throw new Error(z.prettifyError(parsed.error))
      return run(parsed.data, caller)
    },
  }
}

export function projectOf(folder: string | undefined) {
  return findProject(useProjectStore.getState().projects, folder)
}

export function findFolders(wanted: string, chat: Conversation): string[] {
  const { projects } = useProjectStore.getState()
  const name = wanted.trim().toLowerCase()
  const project = projects.find(
    (project) =>
      project.id === wanted ||
      project.name.toLowerCase() === name ||
      project.folders.includes(wanted)
  )
  if (project) return project.folders
  if (wanted === chat.folder) return [wanted]
  const names = projects.map(({ name }) => name).join(", ")
  throw new Error(
    `rcode has no project ${JSON.stringify(wanted)}. It has: ${names || "none"}.`
  )
}

export function chooseFolder(
  wanted: string | undefined,
  chat: Conversation
): string | undefined {
  if (!wanted) return chat.folder
  const folders = findFolders(wanted, chat)
  return folders.includes(wanted) ? wanted : folders[0]
}

/**
 * Refuses what only the person can ask for. Or agents could go on starting
 * each other by themselves, from a step of a workflow too.
 */
export function refuseUnasked({ chat }: Caller): void {
  const asked = chat.turns.findLast(
    ({ prompt }) => prompt && !prompt.watch
  )?.prompt
  const kind = asked?.sentBy?.kind
  if (
    kind === "chat" ||
    chat.turns.some(({ prompt }) => prompt?.sentBy?.kind === "workflow") ||
    kind === "outside" ||
    isInWorkflow(chat.id)
  ) {
    throw new Error(
      "Another agent or a workflow gave you this work. Only the person can ask for this."
    )
  }
  if (asked?.guest) {
    throw new Error(
      "A guest of this chat asked for this work. Only the person can ask for this."
    )
  }
}

/** A picture that goes with what a tool answers, for the agent to look at. */
export type ToolImage = { data: string; mimeType: string }

/** An answer that is more than text. */
export class PictureAnswer {
  readonly result: unknown
  readonly image: ToolImage

  constructor(result: unknown, image: ToolImage) {
    this.result = result
    this.image = image
  }
}
