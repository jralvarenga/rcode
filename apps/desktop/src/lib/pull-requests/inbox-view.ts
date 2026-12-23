import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { InboxSectionId, InboxSort } from "@/lib/pull-requests/inbox"

/** How many rows a section shows, and how many more each click adds. */
export const ROWS_STEP = 10

interface InboxView {
  isIndexShown: boolean
  /** The only repository (`owner/name`) or owner to show, or everything. */
  repository: string | undefined
  /** The sections folded or opened by hand. */
  open: Partial<Record<InboxSectionId, boolean>>
  sorts: Partial<Record<InboxSectionId, InboxSort>>
  filter: string
  shown: Partial<Record<InboxSectionId, number>>
}

/**
 * How the list is set up. A pull request opens over the list, so this lives
 * outside of it. The filter and how far each section was expanded last until
 * the app quits.
 */
export const useInboxView = create<InboxView>()(
  persist(
    (): InboxView => ({
      isIndexShown: true,
      repository: undefined,
      open: {},
      sorts: {},
      filter: "",
      shown: {},
    }),
    {
      name: "rcode-pull-request-inbox",
      partialize: ({ isIndexShown, repository, open, sorts }) => ({
        isIndexShown,
        repository,
        open,
        sorts,
      }),
    }
  )
)

export function setSectionOpen(id: InboxSectionId, isOpen: boolean): void {
  useInboxView.setState(({ open }) => ({ open: { ...open, [id]: isOpen } }))
}

export function setSectionSort(id: InboxSectionId, sort: InboxSort): void {
  useInboxView.setState(({ sorts }) => ({ sorts: { ...sorts, [id]: sort } }))
}

export function showMoreRows(id: InboxSectionId): void {
  useInboxView.setState(({ shown }) => ({
    shown: { ...shown, [id]: (shown[id] ?? ROWS_STEP) + ROWS_STEP },
  }))
}

/** Where the list was scrolled to. Not state: nothing is drawn from it. */
export const inboxScroll = { top: 0 }
