import { listDraft } from "@/lib/chat/list"
import { useChatStore } from "@/lib/chat/store"
import { useProjectStore } from "@/lib/projects/store"
import { projectScope } from "@/lib/terminal/store"

/** The chat or project a terminal belongs to, unless it's gone or neither. */
export function useScopeName(scope: string | null): string | undefined {
  const chat = useChatStore(({ chats, saved, drafts, draftId }) => {
    if (scope === null) return undefined
    const title = (chats[scope] ?? saved[scope])?.title
    if (title) return title
    const draft = drafts[scope]
    // One that is being written is named after its text, like in its tab.
    return (
      (draft && listDraft(scope, draft)?.title) ??
      (scope === draftId || draft ? "New chat" : undefined)
    )
  })
  const project = useProjectStore(
    ({ projects }) =>
      projects.find(({ id }) => projectScope(id) === scope)?.name
  )
  return chat ?? project
}
