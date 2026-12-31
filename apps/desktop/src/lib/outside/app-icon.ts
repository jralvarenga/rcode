import type { AgentId } from "@/models/chat"

/** Which mark stands for an app: an agent's or an editor's. */
export type AppIcon = { agent: AgentId } | { editor: string }

/** In order, since a name can fit two: "Claude Code in Cursor" is Claude. */
const known: readonly [words: RegExp, icon: AppIcon][] = [
  [/\bclaude\b/i, { agent: "claude" }],
  [/\b(codex|chatgpt|openai)\b/i, { agent: "openai" }],
  [/\bgrok\b/i, { agent: "grok" }],
  [/\bopencode\b/i, { agent: "opencode" }],
  [/\bcopilot\b/i, { agent: "copilot" }],
  [/\bgemini\b/i, { agent: "gemini" }],
  [/\bantigravity\b/i, { agent: "antigravity" }],
  [/\bcursor\b/i, { editor: "cursor" }],
  [/\b(visual studio code|vs ?code)\b/i, { editor: "vsCode" }],
  [/\bwindsurf\b/i, { editor: "windsurf" }],
  [/\bzed\b/i, { editor: "zed" }],
  [/\bkiro\b/i, { editor: "kiro" }],
]

/** Finds an app's mark by the name it signed in with. */
export function findAppIcon(name: string): AppIcon | undefined {
  return known.find(([words]) => words.test(name))?.[1]
}
