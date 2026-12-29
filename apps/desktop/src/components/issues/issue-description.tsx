import { DescriptionSection } from "@/components/pull-requests/description-section"
import { canRewrite, fromMarkdown, toMarkdown } from "@/lib/issues/bodies"
import { changeIssue } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import type { IssueDetail, IssueSummary } from "@/models/issue"

interface Props {
  issue: IssueSummary
  detail: IssueDetail | undefined
}

/** An issue's description, which its tracker only takes if it's still the same. */
export function IssueDescription({ issue, detail }: Props) {
  const { term, name } = trackerWords(issue.tracker)
  const isWhole = !detail || canRewrite(detail.body, detail.format)
  const mayEdit = detail?.permissions.edit ?? false

  async function save(text: string, before: string): Promise<void> {
    if (!detail) return
    const { body, format } = detail
    // Jira checks its own document, so what the edit started from has to be
    // the one that was read last.
    if (toMarkdown(body, format) !== before && format === "adf") {
      throw new Error(
        "The description changed on Jira since you started. Copy your text, then edit it again."
      )
    }
    await changeIssue(issue.url, {
      kind: "body",
      body: fromMarkdown(text, format),
      expected: format === "adf" ? body : before,
    })
  }

  return (
    <DescriptionSection
      canEdit={mayEdit && isWhole}
      note={
        mayEdit && !isWhole
          ? `It has parts that Markdown can’t hold, so it’s only edited on ${name}.`
          : undefined
      }
      onSave={save}
      placeholder={`Say what this ${term} is about.`}
      source={detail ? toMarkdown(detail.body, detail.format) : null}
      url={issue.url}
    />
  )
}
