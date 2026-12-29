import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { IssueSectionId, IssueSort } from "@/lib/issues/inbox"

/** How many rows a section shows, and how many more each click adds. */
export const ROWS_STEP = 10

interface IssueView {
  isIndexShown: boolean
  /** The only tracker or place to show, as `issueScopeId` names it. */
  scope: string | undefined
  /** The sections folded or opened by hand. */
  open: Partial<Record<IssueSectionId, boolean>>
  sorts: Partial<Record<IssueSectionId, IssueSort>>
  filter: string
  shown: Partial<Record<IssueSectionId, number>>
}

/**
 * How the list is set up. An issue opens over the list, so this lives outside
 * of it. The filter and how far each section was expanded last until the app
 * quits.
 */
export const useIssueView = create<IssueView>()(
  persist(
    (): IssueView => ({
      isIndexShown: true,
      scope: undefined,
      open: {},
      sorts: {},
      filter: "",
      shown: {},
    }),
    {
      name: "rcode-issue-inbox",
      partialize: ({ isIndexShown, scope, open, sorts }) => ({
        isIndexShown,
        scope,
        open,
        sorts,
      }),
    }
  )
)

export function setIssueSectionOpen(id: IssueSectionId, isOpen: boolean): void {
  useIssueView.setState(({ open }) => ({ open: { ...open, [id]: isOpen } }))
}

export function setIssueSort(id: IssueSectionId, sort: IssueSort): void {
  useIssueView.setState(({ sorts }) => ({ sorts: { ...sorts, [id]: sort } }))
}

export function showMoreIssues(id: IssueSectionId): void {
  useIssueView.setState(({ shown }) => ({
    shown: { ...shown, [id]: (shown[id] ?? ROWS_STEP) + ROWS_STEP },
  }))
}

/** Where the list was scrolled to. Not state: nothing is drawn from it. */
export const issueScroll = { top: 0 }
