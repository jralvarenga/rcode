import type { ReplyPart } from "@/models/chat"

/** The pull request the agent opened in a reply, from what `gh` printed. */
export function findOpenedPullRequest(
  parts: readonly ReplyPart[]
): string | undefined {
  for (const part of parts.toReversed()) {
    if (part.type !== "tool" || part.tool.kind !== "command") continue
    if (!/\bgh\s+pr\s+create\b/.test(part.tool.subject)) continue
    const links = part.tool.output?.match(
      /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g
    )
    if (links) return links.at(-1)
  }
  return undefined
}

/** Whether it's the main branch, by its usual names when git can't tell. */
export function isMainBranch(name: string, main: string | null): boolean {
  return main ? name === main : name === "main" || name === "master"
}
