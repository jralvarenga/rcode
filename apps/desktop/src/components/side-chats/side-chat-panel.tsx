import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  ChevronDown,
  Ellipsis,
  MessageSquarePlus,
  MessagesSquare,
  Trash2,
  X,
} from "lucide-react"
import { useState } from "react"
import { SideChatComposer } from "@/components/side-chats/side-chat-composer"
import { SideChatThread } from "@/components/side-chats/side-chat-thread"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import {
  askSideChat,
  deleteSideChat,
  draftKey,
  keepSideChat,
  selectSideChat,
  sideTurns,
  stopSideChat,
  useSideChats,
  writeSideDraft,
} from "@/lib/side-chats/store"
import { workFolder } from "@/lib/worktrees/workspace"

const NEW = "new"

interface Props {
  chatId: string
  onClose: () => void
}

/**
 * Quick questions about a chat, beside it (`/btw`). They never reach its
 * agent, and their own agent only reads.
 */
export function SideChatPanel({ chatId, onClose }: Props) {
  const chat = useChatStore(({ chats }) => chats[chatId])
  const sides = chat?.sideChats ?? []
  const selected = useSideChats(({ selected }) => selected[chatId])
  // Opened without a choice, the latest one shows.
  const side =
    selected === null
      ? undefined
      : (sides.find(({ id }) => id === selected) ?? sides.at(-1))
  const live = useSideChats(({ live }) => (side ? live[side.id] : undefined))
  const draftId = draftKey(chatId, side?.id)
  const draft = useSideChats(({ drafts }) => drafts[draftId] ?? "")
  const { keep, goTo } = useTabActions()
  const [isKeeping, setKeeping] = useState(false)
  const turns = side ? sideTurns(side, live) : []
  const isBusy = turns.at(-1)?.status === "running"
  const hasChat = Boolean(chat?.turns.length)

  async function keepAsChat(): Promise<void> {
    if (!side || isKeeping) return
    setKeeping(true)
    try {
      const id = await keepSideChat(chatId, side.id)
      if (!id) return
      keep(id)
      await goTo(id)
    } catch (error) {
      showError(error, "Couldn’t keep the side chat")
    } finally {
      setKeeping(false)
    }
  }

  return (
    <section
      aria-label="Side chats"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex shrink-0 items-center gap-1 border-b px-2 py-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                className="min-w-0 flex-1 justify-start gap-1.5 px-2 font-medium"
                size="sm"
                variant="ghost"
              />
            }
          >
            <span className="truncate">{side?.title ?? "New side chat"}</span>
            <ChevronDown className="shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Side chats</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                onValueChange={(value: string) =>
                  selectSideChat(chatId, value === NEW ? null : value)
                }
                value={side?.id ?? NEW}
              >
                {sides.toReversed().map(({ id, title }) => (
                  <DropdownMenuRadioItem key={id} value={id}>
                    <span className="truncate">{title}</span>
                  </DropdownMenuRadioItem>
                ))}
                <DropdownMenuRadioItem value={NEW}>
                  New side chat
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          aria-label="New side chat"
          disabled={!side}
          onClick={() => selectSideChat(chatId, null)}
          size="icon-sm"
          title="New side chat"
          variant="ghost"
        >
          <MessageSquarePlus />
        </Button>
        {side && (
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
                onClick={() => deleteSideChat(chatId, side.id)}
                variant="destructive"
              >
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button
          aria-label="Close side chats"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <X />
        </Button>
      </header>
      {side ? (
        <SideChatThread
          chatId={chatId}
          folder={chat && workFolder(chat)}
          projectFolder={chat?.folder}
          turns={turns}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-1 px-4 pb-4">
          <p className="text-sm font-medium">Ask about this chat</p>
          <p className="text-sm text-muted-foreground">
            {hasChat
              ? "Its agent keeps working and never sees this. The answer only reads, so nothing changes."
              : "Send a message first. Side chats ask about what was said."}
          </p>
        </div>
      )}
      <SideChatComposer
        isBusy={isBusy}
        isDisabled={!hasChat}
        key={side?.id ?? NEW}
        onAsk={(question) => askSideChat(chatId, side?.id ?? null, question)}
        onStop={() => side && stopSideChat(chatId, side.id)}
        onTextChange={(text) => writeSideDraft(draftId, text)}
        placeholder={side ? "Ask a follow-up" : "Ask a side question"}
        text={draft}
      />
    </section>
  )
}
