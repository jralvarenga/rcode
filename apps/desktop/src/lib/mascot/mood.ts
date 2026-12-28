import { isLimited } from "@/lib/chat/limits"
import { isSubagentCall, runningSubagents } from "@/lib/chat/subagents"
import { activeWatches } from "@/lib/chat/watches/state"
import type { CatAnimation } from "@/lib/mascot/frames"
import type { AgentTool } from "@/models/agents/session"
import type { ChatTurn, Conversation, ReplyPart } from "@/models/chat"

/**
 * Commands that run tests: a runner by its name, or the `test` command or
 * script of a project's tool. A folder named `tests` isn't one.
 */
const TESTS =
  /\b(vitest|jest|pytest|mocha|playwright|cypress|rspec|phpunit|ctest|nextest)\b|\b(bun|npm|pnpm|yarn|npx|turbo|cargo|go|deno|dotnet|swift|mix|make|gradlew?|mvnw?|flutter|rails)\b[^|;&\n]*\s(run\s+)?test(:[\w-]+)?(?=\s|$)/
/** `git`, with options before its command, such as `-C <folder>`. */
const GIT = String.raw`\bgit(\s+-[cC]\s+\S+|\s+--?[\w-]+(=\S+)?)*\s+`
const COMMIT = new RegExp(`${GIT}(commit|tag|merge|rebase|cherry-pick)\\b`)
const SYNC = new RegExp(
  `${GIT}(push|pull|fetch|clone)\\b|\\bgh\\s+pr\\s+(create|merge)\\b`
)

/** What she does while a tool of the agent runs. */
export function toolMood({ kind, subject, status }: AgentTool): CatAnimation {
  if (status === "failed") return "debugging"
  switch (kind) {
    case "command":
      if (COMMIT.test(subject)) return "git-commit"
      if (SYNC.test(subject)) return "syncing"
      if (TESTS.test(subject)) return "testing"
      return "terminal"
    case "edit":
      return "coding"
    case "read":
      return "reading"
    case "search":
    case "web":
      return "searching"
    case "agent":
      return "delegating"
    default:
      return "loading"
  }
}

/**
 * The agent's own latest step. What its subagents do shows in their tabs,
 * and empty text is a reply that hasn't begun.
 */
function latestStep(parts: readonly ReplyPart[]): ReplyPart | undefined {
  return parts.findLast(
    (part) =>
      part.type !== "subagentText" &&
      !(part.type === "tool" && part.tool.parentId) &&
      !(part.type === "text" && !part.text.trim())
  )
}

/** What she does while the agent writes a reply. */
export function workMood(turn: ChatTurn): CatAnimation {
  const step = latestStep(turn.parts)
  const isPlanning = turn.prompt?.mode === "plan"
  if (!step) return isPlanning ? "planning" : "loading"
  switch (step.type) {
    case "thinking":
      return isPlanning ? "planning" : "thinking"
    case "tool":
      return isSubagentCall(step) ? "delegating" : toolMood(step.tool)
    case "plan":
    case "planDocument":
      return "planning"
    default:
      // Writing what it found, or the plan it was asked for.
      return isPlanning ? "planning" : "coding"
  }
}

/**
 * What a chat's agent is up to, as the cat shows it. `undefined` when it's
 * doing nothing, and she can be herself.
 */
export function chatMood(
  chat: Conversation | undefined,
  hasTasks = false
): CatAnimation | undefined {
  if (!chat) return undefined
  if (chat.requests.length) return "awaiting-approval"
  const turn = chat.turns.at(-1)
  if (turn?.status === "running") {
    if (chat.preparing) return "loading"
    return workMood(turn)
  }
  // Waiting on work handed out, after the reply that handed it out.
  if (hasTasks || runningSubagents(chat).length) return "delegating"
  // Out of plan until it resets: she sleeps it off.
  if (isLimited(chat.limit)) return "nap"
  // Keeping an eye on what the agent waits for.
  if (activeWatches(chat).length) return "look-around"
  return undefined
}

/** How a reply ended, as a moment she reacts to once. */
export function endingMood(
  status: ChatTurn["status"] | undefined
): CatAnimation | undefined {
  if (status === "completed") return "success"
  if (status === "failed") return "error"
  if (status === "interrupted") return "ear-twitch"
  return undefined
}
