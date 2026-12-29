import { fetchCommitContext, fetchPullRequestContext } from "@/lib/git/commands"
import type { GitTarget } from "@/lib/git/dialogs"
import { writeCommitMessage, writePullRequest } from "@/lib/git/texts"

/** Has the chat's model write a message for a commit of these files. */
export async function suggestCommitMessage(
  { chatId, checkout }: GitTarget,
  branch: string,
  paths: string[]
): Promise<string> {
  const context = await fetchCommitContext(checkout, paths)
  if (!context) throw new Error("These files have no changes to describe.")
  return writeCommitMessage(chatId, { branch, ...context })
}

/**
 * Has the chat's model write a pull request from the branch's commits. Without
 * a `base`, it goes into the branch this one started from.
 */
export async function suggestPullRequest(
  { chatId, checkout }: GitTarget,
  head: string,
  base?: string
): Promise<{ title: string; body: string; base: string }> {
  const context = await fetchPullRequestContext(checkout, base)
  const text = await writePullRequest(chatId, { head, ...context })
  return { ...text, base: context.base }
}
