import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@repo/ui/components/empty"
import {
  Ellipsis,
  MessageSquarePlus,
  MessagesSquare,
  Trash2,
} from "lucide-react"
import { useState } from "react"

import { OriginRow } from "@/components/chat/chat-origin"
import { SideChatComposer } from "@/components/side-chats/side-chat-composer"
import { SideChatThread } from "@/components/side-chats/side-chat-thread"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import { closeTabs, sideChatTab } from "@/lib/chat/tabs"
import { showError } from "@/lib/errors"
import {
  askSideChat,
  deleteSideChat,
  keepSideChat,
  sideTurns,
  stopSideChat,
  useSideChats,
  writeSideDraft,
} from "@/lib/side-chats/store"
import { workFolder } from "@/lib/worktrees/workspace"

interface Props {
  chatId: string
  /** One that isn't there yet starts with its first question. */
  sideId: string
}

/**
 * Quick questions about a chat (`/btw`), in a tab of their own. They never
 * reach its agent, and their own agent only reads.
 */
export function SideChatPage({ chatId, sideId }: Props) {
  const chat = useChatStore(({ chats }) => chats[chatId])
  const side = chat?.sideChats?.find(({ id }) => id === sideId)
  const live = useSideChats(({ live }) => live[sideId])
  const draft = useSideChats(({ drafts }) => drafts[sideId] ?? "")
  const { goTo, keep, openInTab } = useTabActions()
  const [isKeeping, setKeeping] = useState(false)
  const turns = side ? sideTurns(side, live) : []
  const isBusy = turns.at(-1)?.status === "running"
  const tab = sideChatTab(chatId, sideId)

  if (!chat) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>This side chat isn’t here</EmptyTitle>
          <EmptyDescription>
            Its chat may have been deleted, or it hasn’t loaded yet.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  async function keepAsChat(): Promise<void> {
    if (isKeeping) return
    setKeeping(true)
    try {
      const id = await keepSideChat(chatId, sideId)
      if (!id) return
      keep(id)
      await goTo(id)
      closeTabs([tab])
    } catch (error) {
      showError(error, "Couldn’t keep the side chat")
    } finally {
      setKeeping(false)
    }
  }

  async function remove(): Promise<void> {
    await goTo(chatId)
    closeTabs([tab])
    deleteSideChat(chatId, sideId)
  }

  return (
    <section
      aria-label="Side chat"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <OriginRow chatId={chatId} label="Side chat of">
        {side && (
          <>
            <Button
              aria-label="New side chat"
              onClick={() =>
                openInTab(sideChatTab(chatId, crypto.randomUUID()))
              }
              size="icon-sm"
              title="New side chat"
              variant="ghost"
            >
              <MessageSquarePlus />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label="Side chat actions"
                    size="icon-sm"
                    title="More"
                    variant="ghost"
                  />
                }
              >
                <Ellipsis />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={isBusy || isKeeping}
                  onClick={() => void keepAsChat()}
                >
                  <MessagesSquare />
                  Keep as chat
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => void remove()}
                  variant="destructive"
                >
                  <Trash2 />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </OriginRow>
      {side ? (
        <SideChatThread
          chatId={chatId}
          folder={workFolder(chat)}
          projectFolder={chat.folder}
          turns={turns}
        />
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-[688px] flex-1 flex-col justify-end gap-1 px-10 pb-4">
          <h1 className="text-sm font-medium">Ask about this chat</h1>
          <p className="text-sm text-muted-foreground">
            Get a quick answer without interrupting its agent.
          </p>
        </div>
      )}
      <SideChatComposer
        isBusy={isBusy}
        isDisabled={!chat.turns.length}
        onAsk={(question) => askSideChat(chatId, sideId, question)}
        onStop={() => stopSideChat(chatId, sideId)}
        onTextChange={(text) => writeSideDraft(sideId, text)}
        placeholder={side ? "Ask a follow-up" : "Ask a side question"}
        text={draft}
      />
    </section>
  )
}
