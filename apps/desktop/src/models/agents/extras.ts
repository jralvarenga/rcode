import { z } from "zod"

export const agentCommandSchema = z.object({
  name: z.string(),
  description: z.string(),
})
export type AgentCommand = z.infer<typeof agentCommandSchema>

/** What a provider's CLI has besides its models, as the CLI lists it. */
export const agentExtrasSchema = z.object({
  commands: z.array(agentCommandSchema).default([]),
  skills: z.array(
    z.object({
      name: z.string(),
      description: z.string().nullable(),
      path: z.string().nullable(),
    })
  ),
  plugins: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      icon: z.string().nullable(),
      iconDark: z.string().nullable(),
    })
  ),
})

export const agentServerSchema = z.object({
  name: z.string(),
  status: z.enum(["connected", "needsSignIn", "failed", "disabled", "unknown"]),
  /** Where a remote one is, without the rest of its address. */
  host: z.string().nullable(),
})

export type AgentExtras = z.infer<typeof agentExtrasSchema>
export type AgentSkill = AgentExtras["skills"][number]
export type AgentPlugin = AgentExtras["plugins"][number]
export type AgentServer = z.infer<typeof agentServerSchema>
