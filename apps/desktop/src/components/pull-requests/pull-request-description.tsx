import { DescriptionSection } from "@/components/pull-requests/description-section"
import { changePullRequest } from "@/lib/pull-requests/queries"
import type { PullRequestPreview } from "@/models/pull-request"

interface Props {
  pr: PullRequestPreview
  /** Off until its host says that this account may. */
  canEdit: boolean
}

/** A pull request's description, which its host only takes if it's still the same. */
export function PullRequestDescription({ pr, canEdit }: Props) {
  return (
    <DescriptionSection
      canEdit={canEdit}
      onSave={(body, expected) =>
        changePullRequest(pr.url, { kind: "body", body, expected })
      }
      placeholder="Say what this pull request does and why."
      source={pr.body}
      url={pr.url}
    />
  )
}
