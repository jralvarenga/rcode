import { z } from "zod"

import type { Choice } from "@/lib/orchestration/targets"
import type { Conversation } from "@/models/chat"

/** The chat that calls a tool, its latest message and what it may do. */
export type Caller = {
  chat: Conversation
  turnId: string | undefined
  own: Choice
}

export type AgentTool = {
  name: string
  description: string
  schema: z.ZodType
  /** Whether it changes nothing, so an agent never has to ask to use it. */
  isReadOnly: boolean
  run: (input: unknown, caller: Caller) => Promise<unknown>
}

/** Describes a tool, whose input is checked before it runs. */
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

/** An answer with a picture for the agent to look at. */
export class Pictured {
  readonly answer: unknown
  /** A JPEG in base64. */
  readonly image: string

  constructor(answer: unknown, image: string) {
    this.answer = answer
    this.image = image
  }
}
