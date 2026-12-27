import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Spinner } from "@repo/ui/components/spinner"
import { Copy, Ellipsis, FileText, GitFork, Share } from "lucide-react"
import { type MouseEvent, useState } from "react"

import {
  CopyAction,
  MessageAction,
  MessageActions,
  MessageTime,
} from "@/components/chat/message-action"
import { PieceIn } from "@/components/chat/piece-in"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { formatDuration } from "@/lib/chat/activity"
import { branchOff } from "@/lib/chat/branch-off"
import { replyText, transcript } from "@/lib/chat/reply-text"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { hasModifier } from "@/lib/platform"
import { canShare, shareMarkdown, shareText } from "@/lib/share"
import type { ChatTurn } from "@/models/chat"

interface Props {
  chatId: string
  turn: ChatTurn
  isLast: boolean
}

/**
 * What to do with a finished reply: copy it, share it or go on from it in a
 * new chat. Older ones show it when pointed at.
 */
export function ReplyActions({ chatId, turn, isLast }: Props) {
  const { goTo, keep } = useTabActions()
  const [isBranching, setBranching] = useState(false)
  if (turn.status === "running") return null
  const text = replyText(turn)

  /** Goes on in a new chat, or with ⌘ (Ctrl) held, only opens its tab. */
  async function branch(event: MouseEvent): Promise<void> {
    if (isBranching) return
    const staysHere = hasModifier(event)
    setBranching(true)
    try {
      const id = await branchOff(chatId, turn.id)
      if (!id) return
      keep(id)
      if (!staysHere) await goTo(id)
    } catch (error) {
      showError(error, "Couldn’t branch off the chat")
    } finally {
      setBranching(false)
    }
  }

  function copyChat(): void {
    const chat = useChatStore.getState().chats[chatId]
    if (!chat) return
    navigator.clipboard
      .writeText(transcript(chat.turns, turn.id))
      .catch((error: unknown) => showError(error, "Couldn’t copy the chat"))
  }

  function shareFile(): void {
    const title = useChatStore.getState().chats[chatId]?.title ?? "Reply"
    void shareMarkdown(title, text)
  }

  return (
    <PieceIn className="-ml-1">
      <MessageActions isPinned={isLast}>
        {text && <CopyAction label="Copy reply" text={text} />}
        {text && canShare && (
          <MessageAction label="Share" onClick={() => void shareText(text)}>
            <Share />
          </MessageAction>
        )}
        <MessageAction
          aria-busy={isBranching}
          label="Branch off to a new chat"
          onClick={(event) => void branch(event)}
        >
          {isBranching ? <Spinner /> : <GitFork />}
        </MessageAction>
        <DropdownMenu>
          <DropdownMenuTrigger render={<MessageAction label="More" />}>
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {turn.model.name}
                {turn.endedAt
                  ? ` · ${formatDuration(turn.endedAt - turn.startedAt)}`
                  : null}
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={copyChat}>
                <Copy />
                Copy chat
              </DropdownMenuItem>
              {text && canShare && (
                <DropdownMenuItem onSelect={shareFile}>
                  <FileText />
                  Share as Markdown file
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <MessageTime at={turn.endedAt ?? turn.startedAt} />
      </MessageActions>
    </PieceIn>
  )
}
