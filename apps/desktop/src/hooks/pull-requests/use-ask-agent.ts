import { toast } from "@repo/ui/components/toast"
import { useNavigate } from "@tanstack/react-router"

import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartPrompt } from "@/hooks/chat/use-start-prompt"
import { usePullRequestChat } from "@/hooks/pull-requests/use-pull-request-chats"
import {
  addLineComment,
  changeDraft,
  findPullRequestDraft,
  startNewChat,
} from "@/lib/chat/drafts"
import { openChat } from "@/lib/chat/history"
import { linkPullRequest } from "@/lib/chat/organize"
import { continueChat, useChatStore } from "@/lib/chat/store"
import { countLineComments } from "@/lib/line-comments/format"
import {
  keepAgentReview,
  reviewRequest,
} from "@/lib/pull-requests/agent-reviews"
import { addPrompt } from "@/lib/pull-requests/chats"
import { conflictsPrompt } from "@/lib/pull-requests/conflicts"
import { hostCommands, pullRequestTerm } from "@/lib/pull-requests/hosts"
import type { ListedChat } from "@/models/chat"
import type { LineComment } from "@/models/line-comment"
import type { ListedProject } from "@/models/project"
import type { PullRequestPreview } from "@/models/pull-request"

export type AgentAsk =
  "review" | "fixChecks" | "fixComments" | "fixConflicts" | "question"

interface AskAgent {
  /** The chat that gets what is asked, unless it's the first thing asked. */
  chat: ListedChat | undefined
  /**
   * Writes a prompt and opens its chat: the person sends it. `details` go
   * after it, like the failed checks' logs.
   */
  ask: (ask: AgentAsk, details?: string) => void
  /** Sends a request at once and opens its chat, for those that only read. */
  send: (request: "review" | "explain") => Promise<void>
  /** Leaves lines in its chat's composer, and stays on the page for more. */
  addLines: (lines: Omit<LineComment, "id" | "place">) => void
  /** Whether there is an agent to send it to. */
  state: ReturnType<typeof useStartPrompt>["state"]
}

/**
 * Asks an agent about a pull request. Everything goes to one chat: the one
 * linked to it, or the one that the first thing asked starts, in a folder of
 * that repository when one is known.
 */
export function useAskAgent(pr: PullRequestPreview): AskAgent {
  const navigate = useNavigate()
  const chat = usePullRequestChat(pr)
  const { active } = useChatList()
  const { start, state } = useStartPrompt()

  function open(chatId: string): void {
    const { chats, draftId } = useChatStore.getState()
    // The one New chat is writing keeps its page, until it's sent.
    if (chatId === draftId && !chats[chatId]) {
      void navigate({ to: "/new" })
    } else void navigate({ to: "/chats/$chatId", params: { chatId } })
  }

  function ask(kind: AgentAsk, details?: string): void {
    const prompt = prompts[kind](pr)
    const text = details?.trim() ? `${prompt}\n\n${details.trim()}` : prompt
    const chatId = chat?.id ?? findPullRequestDraft(pr.url)
    if (chatId) {
      const written = useChatStore.getState().drafts[chatId]?.text ?? ""
      const ours = Object.values(prompts).map((prompt) => prompt(pr))
      changeDraft(chatId, { text: addPrompt(written, text, ours) })
      open(chatId)
      return
    }
    open(startDraft(text))
  }

  /** Starts the chat about it, not sent yet. */
  function startDraft(text: string): string {
    startNewChat()
    const { draftId } = useChatStore.getState()
    // Said even when there is none, or the last folder used would be taken.
    const folder = findFolder(pr, active.projects)
    changeDraft(draftId, { text, folder, pullRequest: pr.url })
    return draftId
  }

  function addLines(lines: Omit<LineComment, "id" | "place">): void {
    const chatId =
      chat?.id ??
      findPullRequestDraft(pr.url) ??
      startDraft(prompts.question(pr))
    const id = crypto.randomUUID()
    addLineComment(chatId, { ...lines, id, place: pr.url })
    const count =
      useChatStore.getState().drafts[chatId]?.lineComments?.length ?? 1
    toast.success("Added to the chat", {
      id: `lines:${pr.url}`,
      description: `${countLineComments(count)} waiting in its composer.`,
      action: { label: "Open chat", onAction: () => open(chatId) },
    })
  }

  async function send(request: "review" | "explain"): Promise<void> {
    const text = request === "review" ? prompts.review(pr) : explainPrompt(pr)
    if (chat) {
      // Its messages are read first, or this one would replace them. When
      // they can't be, the page says why.
      await openChat(chat.id)?.catch(() => undefined)
      const opened = useChatStore.getState().chats[chat.id]
      if (opened && !continueChat(chat.id, text)) {
        start({ text, folder: opened.folder, chatId: chat.id })
      }
      if (opened && request === "review") {
        keepAgentReview(pr.url, chat.id, true)
      }
      open(chat.id)
      return
    }
    const draftId = findPullRequestDraft(pr.url)
    const draft = draftId && useChatStore.getState().drafts[draftId]
    const chatId = start({
      text,
      folder: draft ? draft.folder : findFolder(pr, active.projects),
      chatId: draftId,
    })
    if (!chatId) return
    linkPullRequest(chatId, pr.url)
    if (request === "review") keepAgentReview(pr.url, chatId, true)
    void navigate({ to: "/chats/$chatId", params: { chatId } })
  }

  return { chat, ask, send, addLines, state }
}

/** The folder of the project that has the repository, if one does. */
export function findFolder(
  pr: Pick<PullRequestPreview, "repository">,
  projects: ListedProject[]
): string | undefined {
  const repository = pr.repository.split("/").at(-1)?.toLowerCase()
  return projects
    .flatMap(({ folders }) => folders)
    .find((path) => path.split("/").at(-1)?.toLowerCase() === repository)
}

/** Asks for a review, with what the person wrote so far. */
export function reviewPrompt(pr: PullRequestPreview, notes: string): string {
  const written = notes.trim()
  return written
    ? `${prompts.review(pr)}\n\nMy notes so far:\n\n${written}`
    : prompts.review(pr)
}

/** Asks for a walk through the changes. */
function explainPrompt(pr: PullRequestPreview): string {
  return `Explain this ${term(pr)} to me: ${pr.url}\n\n${read(pr)} Say what it does and why, then walk me through the diff in the order that makes it easiest to follow, and point out the parts to read closely. Don't change or push anything.`
}

/** `pull request`, or `merge request` on GitLab. */
const term = (pr: PullRequestPreview) => pullRequestTerm(pr.host)

const read = (pr: PullRequestPreview) => {
  const { view, diff } = hostCommands(pr)
  return `Read it with \`${view}\` and \`${diff}\`.`
}

const prompts: Record<AgentAsk, (pr: PullRequestPreview) => string> = {
  review: (pr) =>
    `${reviewRequest(pr.url)}\n${read(pr)} Tell me what could break, what's wrong or missing, and what you'd change before it merges. Don't push anything.`,
  question: (pr) => `About this ${term(pr)}: ${pr.url}\n\n`,
  fixChecks: (pr) =>
    `The checks on this ${term(pr)} are failing: ${pr.url}\n\nFind out why with \`${hostCommands(pr).checks}\` and the failing runs' logs, then fix them on the \`${pr.headRef}\` branch.`,
  fixConflicts: conflictsPrompt,
  fixComments: (pr) =>
    `This ${term(pr)} has review comments that aren't resolved: ${pr.url}\n\n${read(pr)} Read the open review threads with ${hostCommands(pr).comments}, check whether each one is right, and fix those that are on the \`${pr.headRef}\` branch. Tell me which ones you left and why. Don't push anything until I say so.`,
}
