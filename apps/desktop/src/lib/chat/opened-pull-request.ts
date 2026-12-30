import { sameServer } from "@/lib/accounts/self-hosted"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import type { HostId } from "@/models/accounts/connection"
import type { ReplyPart } from "@/models/chat"

/** The command of each host's CLI that opens one. */
const creates: Record<HostId, RegExp> = {
  github: /\bgh\s+pr\s+create\b/,
  gitlab: /\bglab\s+mr\s+(?:create|new)\b/,
  bitbucket: /\bbkt\s+pr\s+create\b/,
  forgejo: /\b(?:fj|gt|tea)\s+(?:pr|pull)\s+(?:create|new)\b/,
  bitbucketDataCenter: /\bbkt\s+pr\s+create\b/,
  origin: /\borigin\s+pr\s+(?:create|new)\b/,
}

/**
 * The pull request the agent opened in a reply, from what `gh pr create`,
 * `glab mr create`, `bkt pr create` or `origin pr create` printed. Only a link
 * of the host whose command ran counts, so one it only mentions doesn't.
 */
export function findOpenedPullRequest(
  parts: readonly ReplyPart[],
  connected: readonly string[] = []
): string | undefined {
  for (const part of parts.toReversed()) {
    if (part.type !== "tool" || part.tool.kind !== "command") continue
    const { subject, output } = part.tool
    const hosts = Object.entries(creates).flatMap(([host, command]) =>
      command.test(subject) ? [host] : []
    )
    if (!hosts.length || !output) continue
    const opened = (output.match(/https:\/\/[^\s"'<>()[\]`]+/g) ?? [])
      .map((link) => readPullRequestUrl(link))
      .filter(
        (address) =>
          address &&
          hosts.includes(address.host) &&
          (!address.server ||
            connected.some((known) => sameServer(known, address.server ?? "")))
      )
      .at(-1)
    if (opened) return opened.url
  }
  return undefined
}

/** Whether it's the main branch, by its usual names when git can't tell. */
export function isMainBranch(name: string, main: string | null): boolean {
  return main ? name === main : name === "main" || name === "master"
}
