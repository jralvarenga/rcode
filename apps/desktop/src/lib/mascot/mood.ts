import type { CatAnimation } from "@repo/ui/lib/mascot/frames"
import { isLimited } from "@/lib/chat/limits"
import { isSubagentCall, runningSubagents } from "@/lib/chat/subagents"
import { activeWatches } from "@/lib/chat/watches/state"
import type { AgentTool } from "@/models/agents/session"
import type { ChatTurn, Conversation, ReplyPart } from "@/models/chat"

/** A test runner by its name, on its own or through what starts it. */
const RUNNER =
  /^((npx|bunx|pnpx|uvx|uv run|poetry run|bundle exec|(npm|pnpm|yarn) exec|python3? -m)\s+)?(vitest|jest|pytest|mocha|playwright|cypress|rspec|phpunit|ctest)(?=\s|$)/
/** The `test` command or script of a project's tool. */
const TEST_COMMAND =
  /^(\.\/)?(bun|npm|pnpm|yarn|npx|bunx|turbo|cargo|go|deno|dotnet|swift|mix|make|gradlew?|mvnw?|flutter|rails)\s(.*\s)?(test(:[\w-]+)?|nextest)(?=\s|$)/
/** `git`, with options before its command, such as `-C <folder>`. */
const GIT = String.raw`^git(\s+(-[cC]\s+("[^"]*"|'[^']*'|\S+)|(?!-[cC]\s)--?\w[\w-]*(=\S+)?))*\s+`
const COMMIT = new RegExp(
  `${GIT}(commit|tag|merge|rebase|cherry-pick)(?=\\s|$)`
)
const SYNC = new RegExp(
  `${GIT}(push|pull|fetch|clone)(?=\\s|$)|^gh\\s+pr\\s+(create|merge)(?=\\s|$)`
)

/** The commands in a line of shell, without the variables set for each. */
function commandsIn(line: string): string[] {
  return line
    .split(/[|;&\n]+/)
    .map((command) => command.trim().replace(/^(\w+=\S*\s+)+/, ""))
}

/** What she does while a command runs. */
function commandMood(line: string): CatAnimation {
  const commands = commandsIn(line)
  const runs = (pattern: RegExp) =>
    commands.some((command) => pattern.test(command))
  if (runs(COMMIT)) return "git-commit"
  if (runs(SYNC)) return "syncing"
  if (runs(RUNNER) || runs(TEST_COMMAND)) return "testing"
  return "terminal"
}

/** What she does while a tool of the agent runs. */
export function toolMood({ kind, subject, status }: AgentTool): CatAnimation {
  if (status === "failed") return "debugging"
  switch (kind) {
    case "command":
      return commandMood(subject)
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
  // A watch's command waits for the person too, until it's allowed.
  if (
    chat.requests.length ||
    chat.watches?.some(({ status }) => status === "approval")
  )
    return "awaiting-approval"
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
