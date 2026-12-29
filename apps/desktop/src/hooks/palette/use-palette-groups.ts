import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { useChatList } from "@/hooks/chat/use-chat-list"
import { useCurrentTab } from "@/hooks/chat/use-chat-tabs"
import { useIssueInbox } from "@/hooks/issues/use-issue-inbox"
import { usePaletteActions } from "@/hooks/palette/use-palette-actions"
import { usePullRequestInbox } from "@/hooks/pull-requests/use-pull-request-inbox"
import { useDebounced } from "@/hooks/use-debounced"
import { flattenChats } from "@/lib/chat/list"
import { eachIssue } from "@/lib/issues/inbox"
import {
  groupItems,
  type PaletteGroup,
  type PaletteTab,
} from "@/lib/palette/items"
import { messageSearchOptions } from "@/lib/palette/queries"
import { useProjectStore } from "@/lib/projects/store"
import type { ListedChat } from "@/models/chat"

const TYPING_MS = 120

type PaletteResults = {
  groups: PaletteGroup[]
  /** Whether more may still come. */
  isSearching: boolean
}

/** What a tab of the palette lists for a search. */
export function usePaletteGroups(
  tab: PaletteTab,
  query: string
): PaletteResults {
  const { active, archived } = useChatList()
  const savedProjects = useProjectStore((state) => state.projects)
  const currentId = useCurrentTab()
  const inbox = usePullRequestInbox()
  const issueInbox = useIssueInbox()
  const actions = usePaletteActions(active.projects)

  const searchesMessages = tab === "all" || tab === "messages"
  const settledQuery = useDebounced(query, TYPING_MS)
  const messages = useQuery(
    messageSearchOptions(searchesMessages && query ? settledQuery : "")
  )

  const chats = useMemo(
    () =>
      latestFirst([
        ...flattenChats(active),
        ...active.settled,
        ...active.snoozed,
        ...flattenChats(archived),
      ]),
    [active, archived]
  )
  const pullRequests = useMemo(() => {
    const { review, mine, assigned, watching, closed } = inbox.data ?? {}
    const every = [review, mine, assigned, watching, closed]
    return every.flatMap((list) => list ?? [])
  }, [inbox.data])

  const issues = useMemo(
    () => (issueInbox.data ? eachIssue(issueInbox.data) : []),
    [issueInbox.data]
  )

  return {
    groups: groupItems(tab, query, {
      chats,
      matches: messages.data ?? [],
      projects: active.projects,
      savedProjects,
      pullRequests,
      issues,
      actions,
      currentId,
    }),
    isSearching:
      (searchesMessages &&
        Boolean(query) &&
        (settledQuery !== query || messages.isFetching)) ||
      (tab === "pullRequests" && inbox.isPending) ||
      (tab === "issues" && issueInbox.isPending),
  }
}

function latestFirst(chats: readonly ListedChat[]): ListedChat[] {
  return chats.toSorted((a, b) => Number(b.updatedAt) - Number(a.updatedAt))
}
