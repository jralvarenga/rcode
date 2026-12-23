import { Button } from "@repo/ui/components/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { cn } from "@repo/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { Bot, GitPullRequest, MessageCircle, SquarePen, X } from "lucide-react"
import { AnimatePresence, Reorder, useReducedMotion } from "motion/react"
import { useEffect, useMemo, useRef } from "react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import {
  ChatPullRequestIcon,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { WorkingRing } from "@/components/working-ring"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useGithubAccountKey } from "@/hooks/pull-requests/use-pull-request-inbox"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import {
  type PullRequestState,
  pullRequestOptions,
} from "@/lib/chat/pull-requests"
import { useChatStore } from "@/lib/chat/store"
import { findSubagentCall, parseTab, subagentTitle } from "@/lib/chat/subagents"
import { isPullRequestTab, reorderTabs, useTabStore } from "@/lib/chat/tabs"
import { modifierKey } from "@/lib/platform"
import { findListed } from "@/lib/pull-requests/queries"
import type { ListedChat } from "@/models/chat"

// `ease-panel`, like the sidebar's rows.
const ease = [0.32, 0.72, 0, 1] as const

/** Every listed chat by id, archived ones too. */
function useChatsById(): Map<string, ListedChat> {
  const lists = useChatList()
  return useMemo(() => {
    const byId = new Map<string, ListedChat>()
    for (const { projects, chats } of [lists.active, lists.archived]) {
      for (const project of projects) {
        for (const chat of project.recentChats) byId.set(chat.id, chat)
      }
      for (const chat of chats) byId.set(chat.id, chat)
    }
    return byId
  }, [lists])
}

/**
 * The open chats and pull requests as tabs, like a browser's. A click shows one, a middle click
 * or its cross closes it, and dragging reorders them. When they don't fit,
 * they shrink, then scroll, and the current one stays in view. Its empty
 * space drags the window, like the rest of the topbar.
 */
export function ChatTabs() {
  const ids = useTabStore((state) => state.ids)
  const draftId = useChatStore((state) => state.draftId)
  const chats = useChatsById()
  const actions = useTabActions()
  const { current } = actions
  const listRef = useRef<HTMLUListElement>(null)
  const isReduced = useReducedMotion()

  // The current tab scrolls into view, wherever it was opened from.
  useEffect(() => {
    if (current === undefined) return
    const tab = listRef.current?.querySelector(
      `[data-tab="${CSS.escape(current)}"]`
    )
    tab?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: isReduced ? "auto" : "smooth",
    })
  }, [current, isReduced])

  return (
    <nav
      aria-label="Open tabs"
      className="flex h-full min-w-0 flex-1 items-center"
      data-tauri-drag-region
    >
      <Reorder.Group
        as="ul"
        axis="x"
        className="flex h-full min-w-0 scrollbar-none items-center gap-1 overflow-x-auto scroll-fade-x"
        data-tauri-drag-region
        onReorder={reorderTabs}
        ref={listRef}
        values={ids}
      >
        <AnimatePresence initial={false}>
          {ids.map((id, index) => (
            <ChatTab
              actions={actions}
              chat={chats.get(id)}
              id={id}
              isCurrent={id === current}
              isNewChat={id === draftId}
              isReduced={Boolean(isReduced)}
              key={id}
              right={ids.slice(index + 1)}
              others={ids.filter((other) => other !== id)}
            />
          ))}
        </AnimatePresence>
      </Reorder.Group>
    </nav>
  )
}

interface TabProps {
  id: string
  chat: ListedChat | undefined
  isCurrent: boolean
  isNewChat: boolean
  isReduced: boolean
  /** The tabs after it, and every other one, for its menu. */
  right: string[]
  others: string[]
  actions: ReturnType<typeof useTabActions>
}

function ChatTab({
  id,
  chat,
  isCurrent,
  isNewChat,
  isReduced,
  right,
  others,
  actions: { goTo, close },
}: TabProps) {
  const wasDragged = useRef(false)
  const subagent = useSubagentTab(id)
  const pullRequest = usePullRequestTab(id)
  const title =
    pullRequest?.title ??
    subagent?.title ??
    chat?.title ??
    (isNewChat ? "New chat" : "Chat")

  return (
    <Reorder.Item
      animate={{ opacity: 1, scale: 1 }}
      as="li"
      className="flex w-44 min-w-28 shrink"
      data-tab={id}
      exit={{ opacity: 0, scale: 0.96 }}
      initial={{ opacity: 0, scale: 0.96 }}
      onDragEnd={() => {
        // The click that ends a drag doesn't open the tab.
        requestAnimationFrame(() => {
          wasDragged.current = false
        })
      }}
      onDragStart={() => {
        wasDragged.current = true
      }}
      transition={{ duration: isReduced ? 0 : 0.2, ease }}
      value={id}
    >
      <ContextMenu>
        <ContextMenuTrigger
          className={cn(
            "group/tab relative flex h-7 w-full min-w-0 items-center rounded-lg text-sm transition-colors duration-100 has-[button:focus-visible]:ring-3 has-[button:focus-visible]:ring-ring/50 motion-reduce:transition-none",
            isCurrent
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          )}
        >
          <button
            aria-current={isCurrent ? "page" : undefined}
            className="flex h-full min-w-0 flex-1 cursor-default items-center gap-2 pr-7 pl-2.5 outline-none"
            onAuxClick={(event) => {
              if (event.button !== 1) return
              event.preventDefault()
              void close([id])
            }}
            onClick={() => {
              if (!wasDragged.current && !isCurrent) void goTo(id)
            }}
            // A middle click doesn't start the browser's autoscroll.
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault()
            }}
            title={title}
            type="button"
          >
            {pullRequest ? (
              pullRequest.state ? (
                <PullRequestIcon state={pullRequest.state} />
              ) : (
                <GitPullRequest
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
              )
            ) : subagent ? (
              <span
                aria-label={subagent.isRunning ? "Working" : "Finished"}
                className="flex shrink-0"
                role="img"
              >
                {subagent.isRunning ? (
                  <WorkingRing className="size-3.5" />
                ) : (
                  <Bot aria-hidden="true" className="size-3.5" />
                )}
              </span>
            ) : (
              <TabIcon chat={chat} />
            )}
            <span className="min-w-0 flex-1 truncate text-left">{title}</span>
            {chat && !subagent && <ChatPullRequestIcon chat={chat} />}
          </button>
          <span className="absolute right-1 flex size-5 items-center justify-center">
            {chat?.isUnread && !isCurrent && (
              <span
                aria-label="Unread"
                className="size-2 rounded-full bg-usage group-focus-within/tab:hidden group-hover/tab:hidden"
                role="img"
              />
            )}
            <Button
              aria-label={`Close ${title}`}
              className={cn(
                "absolute inset-0 size-5 rounded-md text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100",
                isCurrent
                  ? "opacity-100"
                  : "opacity-0 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100"
              )}
              onClick={() => void close([id])}
              size="icon-xs"
              variant="ghost"
            >
              <X className="size-3.5" />
            </Button>
          </span>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-52" finalFocus="none">
          <ContextMenuItem onSelect={() => void close([id])}>
            Close tab
            <ContextMenuShortcut>{modifierKey}W</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={others.length === 0}
            onSelect={() => void close(others)}
          >
            Close other tabs
          </ContextMenuItem>
          <ContextMenuItem
            disabled={right.length === 0}
            onSelect={() => void close(right)}
          >
            Close tabs to the right
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => void close([id, ...others])}>
            Close all tabs
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </Reorder.Item>
  )
}

/** What the chat is up to, like in the sidebar, or a plain mark when idle. */
function TabIcon({ chat }: { chat: ListedChat | undefined }) {
  if (!chat) {
    return <SquarePen aria-hidden="true" className="size-3.5 shrink-0" />
  }
  if (chat.activity || chat.status) return <ChatActivity chat={chat} />
  return <MessageCircle aria-hidden="true" className="size-3.5 shrink-0" />
}

/** For a pull request's tab: its title and state, or its number until read. */
function usePullRequestTab(
  id: string
): { title: string; state?: PullRequestState } | undefined {
  const account = useGithubAccountKey()
  const isPullRequest = isPullRequestTab(id)
  const { data } = useQuery({
    ...pullRequestOptions(undefined, id, account),
    enabled: isPullRequest && isTauri() && Boolean(account),
  })
  if (!isPullRequest) return undefined
  // The list knows it before GitHub answers.
  const known = data ?? findListed(id, account)
  if (known) return known
  const address = readPullRequestUrl(id)
  return {
    title: address
      ? `${address.repository.split("/")[1]} #${address.number}`
      : "Pull request",
  }
}

/** For a subagent's tab: its name, and whether it still works. */
function useSubagentTab(
  id: string
): { title: string; isRunning: boolean } | undefined {
  const { chatId, agentId } = parseTab(id)
  // The call's part only changes when the call does.
  const part = useChatStore(({ chats }) => {
    const chat = chats[chatId]
    if (agentId === undefined || !chat) return undefined
    return findSubagentCall(chat, agentId)?.part
  })
  if (agentId === undefined) return undefined
  return {
    title: part ? subagentTitle(part) : "Subagent",
    isRunning: part?.tool.status === "running",
  }
}
