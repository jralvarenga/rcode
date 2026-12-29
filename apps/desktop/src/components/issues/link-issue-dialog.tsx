import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { useState } from "react"

import { IssueStateIcon } from "@/components/issues/issue-state-icon"
import { TrackerIcon } from "@/components/issues/tracker-icon"
import { SearchList } from "@/components/worktrees/search-list"
import { useIssueInbox } from "@/hooks/issues/use-issue-inbox"
import {
  closeLinkIssueDialog,
  useLinkIssueDialog,
} from "@/lib/chat/link-issue-dialog"
import { linkIssue } from "@/lib/chat/organize"
import { eachIssue, issueMatches } from "@/lib/issues/inbox"
import { readIssueUrl } from "@/lib/issues/links"
import { formatKey, shortIssueName, trackerName } from "@/lib/issues/trackers"
import type { IssueSummary } from "@/models/issue"

const MAX_LISTED = 50

/** Links an issue to a chat: one of the person's, or any by its link. */
export function LinkIssueDialog() {
  const { chatId, visit } = useLinkIssueDialog()
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(chatId)
  if (chatId && chatId !== last) setLast(chatId)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeLinkIssueDialog()
      }}
      open={chatId !== undefined}
    >
      <DialogContent className="gap-0 overflow-hidden p-0 motion-reduce:animate-none sm:max-w-lg">
        <div className="flex flex-col gap-1.5 p-5 pb-3">
          <DialogTitle>Link an issue</DialogTitle>
          <DialogDescription>
            Find one of yours, or paste a link from GitHub, GitLab, Linear,
            Jira, ClickUp or Azure DevOps.
          </DialogDescription>
        </div>
        <IssueSearch chatId={last} key={visit} />
      </DialogContent>
    </Dialog>
  )
}

function IssueSearch({ chatId }: { chatId: string }) {
  const { data, isPending } = useIssueInbox()
  const listed = data ? eachIssue(data) : []
  const toItem = (issue: IssueSummary) => ({
    id: issue.url,
    icon: <IssueStateIcon state={issue.state} />,
    label: issue.title,
    detail: `${formatKey(issue)} · ${issue.place}`,
    hint: trackerName(issue.tracker),
    onSelect: () => linkIssue(chatId, issue.url),
  })
  return (
    <div className="border-t">
      <SearchList
        empty={
          isPending
            ? "Reading your issues…"
            : "Nothing matches. Paste the issue’s link to link any other."
        }
        getGroups={(query, typed) => {
          const pasted = readIssueUrl(typed)
          if (pasted) {
            return [
              {
                items: [
                  {
                    id: pasted.url,
                    icon: <TrackerIcon tracker={pasted.tracker} />,
                    label: `Link ${shortIssueName(pasted.url)}`,
                    hint: trackerName(pasted.tracker),
                    onSelect: () => linkIssue(chatId, pasted.url),
                  },
                ],
              },
            ]
          }
          return [
            {
              items: listed
                .filter((issue) => issueMatches(issue, query))
                .slice(0, MAX_LISTED)
                .map(toItem),
            },
          ]
        }}
        onDone={closeLinkIssueDialog}
        searchLabel="Search or paste a link"
      />
    </div>
  )
}
