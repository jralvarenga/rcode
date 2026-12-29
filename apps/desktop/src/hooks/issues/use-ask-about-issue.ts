import { useNavigate } from "@tanstack/react-router"

import { useChatList } from "@/hooks/chat/use-chat-list"
import { useIssueChats } from "@/hooks/issues/use-issue-chats"
import { findFolder } from "@/hooks/pull-requests/use-ask-agent"
import { changeDraft, findIssueDraft, startNewChat } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { type IssueAsk, issuePrompt, issuePrompts } from "@/lib/issues/prompts"
import { addPrompt } from "@/lib/pull-requests/chats"
import type { ListedChat } from "@/models/chat"
import type { IssueSummary } from "@/models/issue"

interface AskAboutIssue {
  /** The chat that gets what is asked, unless it's the first thing asked. */
  chat: ListedChat | undefined
  /** Writes a prompt and opens its chat: the person sends it. */
  ask: (ask: IssueAsk) => void
  openChat: (chatId: string) => void
}

/**
 * Asks an agent about an issue. Everything goes to one chat: the latest one
 * linked to it, or the one that the first thing asked starts.
 */
export function useAskAboutIssue(issue: IssueSummary): AskAboutIssue {
  const navigate = useNavigate()
  const { active } = useChatList()
  const chat = useIssueChats(issue.url).linked[0]

  function openChat(chatId: string): void {
    const { chats, draftId } = useChatStore.getState()
    // The one New chat is writing keeps its page, until it's sent.
    if (chatId === draftId && !chats[chatId]) void navigate({ to: "/new" })
    else void navigate({ to: "/chats/$chatId", params: { chatId } })
  }

  function ask(kind: IssueAsk): void {
    const text = issuePrompt(kind, issue)
    const chatId = chat?.id ?? findIssueDraft(issue.url)
    if (chatId) {
      const written = useChatStore.getState().drafts[chatId]?.text ?? ""
      changeDraft(chatId, {
        text: addPrompt(written, text, issuePrompts(issue)),
      })
      openChat(chatId)
      return
    }
    startNewChat()
    const { draftId } = useChatStore.getState()
    // A team or a list doesn't say which project it is, so that stays as the
    // last chat's and the person can change it.
    const isRepository =
      issue.tracker === "github" || issue.tracker === "gitlab"
    const folder = isRepository
      ? { folder: findFolder({ repository: issue.place }, active.projects) }
      : {}
    changeDraft(draftId, { text, ...folder, issue: issue.url })
    openChat(draftId)
  }

  return { chat, ask, openChat }
}
