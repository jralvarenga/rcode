import { z } from "zod"

export const agentIdSchema = z.enum([
  "openai",
  "claude",
  "grok",
  "opencode",
  "copilot",
  "pi",
  "kiro",
  "fx",
  "muse",
  "antigravity",
  "gemini",
])

export const agentStatusSchema = z.object({
  id: agentIdSchema,
  installed: z.boolean(),
  path: z.string().nullable(),
  version: z.string().nullable(),
  latestVersion: z.string().nullable(),
  updateAvailable: z.boolean(),
  auth: z.enum(["signedIn", "signedOut", "unknown"]),
  account: z
    .object({ email: z.string().nullable(), plan: z.string().nullable() })
    .nullable(),
  installCommand: z.string(),
  signInCommand: z.string(),
  updateCommand: z.string().nullable(),
  source: z
    .enum(["native", "homebrew", "npm", "bun", "pnpm", "app"])
    .nullable(),
  /** Whether it edits files even when told to ask first. */
  editsWithoutAsking: z.boolean(),
  message: z.string().nullable(),
})

/** An API key a provider's CLI takes. Its value never reaches the page. */
export const agentKeySchema = z.object({
  /** The environment variable the CLI documents for it. */
  variable: z.string(),
  label: z.string(),
  isSaved: z.boolean(),
})

export const agentTaskSchema = z.object({
  id: agentIdSchema,
  kind: z.enum(["signIn", "install", "update"]),
  status: z.enum(["running", "succeeded", "failed", "cancelled", "handedOff"]),
  command: z.string(),
  output: z.array(z.string()),
  url: z.string().nullable(),
  message: z.string().nullable(),
})

export const agentModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  note: z.string().nullable(),
  isDefault: z.boolean(),
  efforts: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      modelId: z.string().nullable(),
    })
  ),
  defaultEffort: z.string().nullable(),
})

export const connectionTestSchema = z.object({
  ok: z.boolean(),
  protocol: z.string(),
  elapsedMs: z.number(),
  message: z.string().nullable(),
})

export type AgentStatus = z.infer<typeof agentStatusSchema>
export type AgentKey = z.infer<typeof agentKeySchema>
export type AgentTask = z.infer<typeof agentTaskSchema>
export type AgentTaskKind = AgentTask["kind"]
export type ConnectionTest = z.infer<typeof connectionTestSchema>
