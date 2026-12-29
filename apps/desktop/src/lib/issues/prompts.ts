import { trackerWords } from "@/lib/issues/trackers"
import type { IssueSummary } from "@/models/issue"

export type IssueAsk = "work" | "question"

// Only the link goes in them: anyone can write an issue's title, and the
// agent reads the rest with its tool, marked as someone else's words.
const prompts: Record<
  IssueAsk,
  (issue: Pick<IssueSummary, "url" | "tracker">) => string
> = {
  work: ({ url, tracker }) => {
    const { term } = trackerWords(tracker)
    return `Work on this ${term}: ${url}\n\nRead it and its comments with rcode's \`read_issue\` tool, find what has to change, then do it. If it isn't clear what is wanted, ask me before you change anything. Don't change the ${term} itself unless I say so.`
  },
  question: ({ url, tracker }) =>
    `About this ${trackerWords(tracker).term} (read it with rcode's \`read_issue\` tool): ${url}\n\n`,
}

/** What an agent is asked about an issue. */
export function issuePrompt(
  kind: IssueAsk,
  issue: Pick<IssueSummary, "url" | "tracker">
): string {
  return prompts[kind](issue)
}

/** Every prompt rcode writes for an issue, to know them from the person's text. */
export function issuePrompts(
  issue: Pick<IssueSummary, "url" | "tracker">
): string[] {
  return Object.values(prompts).map((prompt) => prompt(issue))
}
