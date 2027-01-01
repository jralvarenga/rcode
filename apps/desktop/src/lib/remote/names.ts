import type { Access, AgentId, ChatModel } from "@/models/chat"
import type { ModelSelection, RuntimeMode } from "@/models/remote-protocol"

/** The project apps show for chats that have none. They can't show a chat without. */
export const NO_PROJECT_ID = "rcode:chats"

/** The option apps choose a model's effort with. */
export const EFFORT_OPTION = "effort"

/** What T3 Code calls each agent, which decides the icon apps show. */
const drivers: Record<AgentId, string> = {
  openai: "codex",
  claude: "claudeAgent",
  // T3 Code runs Grok Build under the name it had before.
  grok: "cursor",
  opencode: "opencode",
  copilot: "githubCopilot",
  pi: "pi",
  kiro: "kiro",
  fx: "fx",
  muse: "muse",
  antigravity: "antigravity",
  gemini: "gemini",
}

export function toDriver(agent: AgentId): string {
  return drivers[agent]
}

export function toAgent(driver: string): AgentId | undefined {
  return (Object.keys(drivers) as AgentId[]).find(
    (agent) => drivers[agent] === driver
  )
}

export function toSelection(
  model: Pick<ChatModel, "agent" | "cliId">,
  effort: string | undefined
): ModelSelection {
  return {
    instanceId: toDriver(model.agent),
    model: model.cliId,
    ...(effort && { options: [{ id: EFFORT_OPTION, value: effort }] }),
  }
}

const modes = {
  ask: "approval-required",
  edits: "auto-accept-edits",
  full: "full-access",
} as const satisfies Record<Access, RuntimeMode>

export function toRuntimeMode(access: Access): RuntimeMode {
  return modes[access]
}

export function toAccess(mode: RuntimeMode): Access {
  if (mode === "full-access") return "full"
  // T3 Code's `auto` lets a model decide, which rcode has nothing like.
  return mode === "approval-required" ? "ask" : "edits"
}

const RUN = "run:"

export function toRunId(turnId: string): string {
  return RUN + turnId
}

export function fromRunId(runId: string): string {
  return runId.startsWith(RUN) ? runId.slice(RUN.length) : runId
}

/** Text apps refuse when it's empty, or has spaces around it. */
export function named(text: string | null | undefined, other: string): string {
  return text?.trim() || other
}

export function iso(time: number | Date): string {
  return new Date(time).toISOString()
}
