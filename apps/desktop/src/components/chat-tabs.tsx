import { Button } from "@repo/ui/components/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { Input } from "@repo/ui/components/input"
import { Kbd } from "@repo/ui/components/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Separator } from "@repo/ui/components/separator"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { useQueries, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import {
  BookOpen,
  Bot,
  Box,
  ChevronDown,
  CircleDot,
  CornerDownRight,
  FileText,
  GitPullRequest,
  MessageCircle,
  MessageCircleQuestion,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  SquarePen,
  Workflow,
  X,
} from "lucide-react"
import {
  AnimatePresence,
  motion,
  Reorder,
  type Transition,
  useReducedMotion,
} from "motion/react"
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useShallow } from "zustand/react/shallow"
import { PageIcon } from "@/components/browser/page-icon"
import { MatchHighlight } from "@/components/chat/match-highlight"
import { IssueStateIcon } from "@/components/issues/issue-state-icon"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatRename } from "@/components/sidebar/chat-rename"
import {
  ChatPullRequestIcon,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { SnoozeMenu } from "@/components/sidebar/snooze-menu"
import { TerminalGlyph } from "@/components/terminal/terminal-glyph"
import { RunMark } from "@/components/workflows/run-mark"
import { WorkingRing } from "@/components/working-ring"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useNewChat } from "@/hooks/chat/use-new-chat"
import { useIssueAccounts } from "@/hooks/issues/use-issue-accounts"
import { useKnownIssue } from "@/hooks/issues/use-known-issue"
import {
  useAccountOf,
  usePullRequestAccounts,
} from "@/hooks/pull-requests/use-pull-request-inbox"
import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import { useScopeName } from "@/hooks/terminal/use-scope-name"
import { useTerminals } from "@/hooks/terminal/use-terminals"
import { useBrowserStore } from "@/lib/browser/store"
import { pageName } from "@/lib/browser/url"
import { renameChat } from "@/lib/chat/organize"
import { listPlans } from "@/lib/chat/plans"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import {
  type PullRequestState,
  pullRequestOptions,
} from "@/lib/chat/pull-requests"
import { useChatStore } from "@/lib/chat/store"
import { findSubagentCall, parseTab, subagentTitle } from "@/lib/chat/subagents"
import {
  isIssueTab,
  isPullRequestTab,
  readPageTab,
  reorderTabs,
  searchTabs,
  useTabStore,
} from "@/lib/chat/tabs"
import { popOutChat } from "@/lib/chat-windows/store"
import { chatWindowsSupported } from "@/lib/chat-windows/windows"
import { useDeviceSelection } from "@/lib/devices/selection"
import { openShareDialog } from "@/lib/guests/dialog"
import { issueAccountOf } from "@/lib/issues/accounts"
import { findKnownIssue } from "@/lib/issues/queries"
import { shortIssueName } from "@/lib/issues/trackers"
import { accountFor, accountKeyOf } from "@/lib/pull-requests/accounts"
import { shortName } from "@/lib/pull-requests/hosts"
import { findListed } from "@/lib/pull-requests/queries"
import { terminalName } from "@/lib/terminal/describe"
import { workflowTabTitle } from "@/lib/workflows/describe"
import { useWorkflowStore } from "@/lib/workflows/store"
import type { ListedChat } from "@/models/chat"
import type { ListedProject } from "@/models/project"

// `ease-panel`, like the sidebar's rows.
const ease = [0.32, 0.72, 0, 1] as const
/** How long a tab takes to grow in or fold away. */
const GROW = 0.26
/** A tab's width, and the least it shrinks to before the row scrolls. */
const TAB_WIDTH = 176
const TAB_MIN_WIDTH = 112
/** How many tabs show at once; the rest are a scroll away. */
const MAX_VISIBLE_TABS = 6
/** The space between tabs, and what New chat and the tab menu take after them. */
const TAB_GAP = 2
const TAB_CONTROLS = 104
/** How far a preview tab's title leans, standing in for italics. */
const PREVIEW_SKEW = -9

type Actions = ReturnType<typeof useTabActions>

/** Every listed chat and project by id, archived chats too. */
function useListed(): {
  chats: Map<string, ListedChat>
  projects: Map<string, ListedProject>
} {
  const lists = useChatList()
  return useMemo(() => {
    const chats = new Map<string, ListedChat>()
    const projects = new Map<string, ListedProject>()
    for (const list of [lists.archived, lists.active]) {
      for (const project of list.projects) {
        projects.set(project.id, project)
        for (const chat of project.recentChats) chats.set(chat.id, chat)
      }
      for (const chat of [
        ...list.chats,
        ...list.settled,
        ...list.snoozed,
        ...list.tasks,
      ]) {
        chats.set(chat.id, chat)
      }
    }
    return { chats, projects }
  }, [lists])
}

/**
 * The open tabs, like VS Code's: a plain click anywhere opens a chat, pull
 * request or page in the preview tab, whose title leans in italics until the
 * next one replaces it. Double-clicking it, ⌘-clicking a link, or sending a
 * message keeps it, and double-clicking a chat's kept tab renames it. A middle
 * click or its cross closes a tab, and dragging reorders them. When they don't
 * fit, they shrink, then scroll, and the current one stays in view. After them
 * come New chat (+) and the menu of every open tab. The empty space drags the
 * window, like the rest of the topbar.
 */
export function ChatTabs() {
  const ids = useTabStore((state) => state.ids)
  const preview = useTabStore((state) => state.preview)
  const draftId = useChatStore((state) => state.draftId)
  const listed = useListed()
  const actions = useTabActions()
  const newChat = useNewChat()
  const newChatKeys = useShortcutLabel("tabs.new")
  const { current } = actions
  const listRef = useRef<HTMLUListElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    setRoom(nav.clientWidth)
    const observer = new ResizeObserver(() => setRoom(nav.clientWidth))
    observer.observe(nav)
    return () => observer.disconnect()
  }, [])
  // At most six tabs show at once, each as wide as the room allows between
  // 112 and 176px; the row scrolls to the rest.
  const visible = Math.max(1, Math.min(ids.length, MAX_VISIBLE_TABS))
  const slot = Math.round(
    Math.min(
      TAB_WIDTH,
      Math.max(
        TAB_MIN_WIDTH,
        (room - TAB_CONTROLS - (visible - 1) * TAB_GAP) / visible
      )
    )
  )
  const isReduced = Boolean(useReducedMotion())

  const keys = useTabKeys(ids, preview)

  // The current tab scrolls into view, wherever it was opened from. One that
  // is still growing in is scrolled to once it has its width.
  useEffect(() => {
    if (current === undefined) return
    const tab = listRef.current?.querySelector<HTMLElement>(
      `[data-tab="${CSS.escape(current)}"]`
    )
    if (!tab) return
    const reveal = () =>
      tab.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: isReduced ? "auto" : "smooth",
      })
    if (isReduced || tab.offsetWidth >= TAB_MIN_WIDTH - 1) {
      reveal()
      return
    }
    const timer = window.setTimeout(reveal, GROW * 1000)
    return () => window.clearTimeout(timer)
  }, [current, isReduced])

  return (
    <nav
      aria-label="Open tabs"
      ref={navRef}
      className="flex h-full min-w-0 flex-1 items-center gap-1"
      data-tauri-drag-region
    >
      <Reorder.Group
        as="ul"
        axis="x"
        className="flex h-full min-w-0 scrollbar-none items-center gap-0.5 overflow-x-auto scroll-fade-x"
        data-tauri-drag-region
        layoutScroll
        onReorder={reorderTabs}
        // A mouse wheel scrolls the row sideways.
        onWheel={(event) => {
          const list = listRef.current
          if (!list || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
          list.scrollLeft += event.deltaY
        }}
        ref={listRef}
        style={{ maxWidth: visible * slot + (visible - 1) * TAB_GAP }}
        values={ids}
      >
        {/* Tabs wait for the room to be measured, so they open at their width. */}
        {room > 0 && (
          <AnimatePresence initial={false}>
            {ids.map((id, index) => (
              <ChatTab
                actions={actions}
                chat={listed.chats.get(id)}
                id={id}
                isCurrent={id === current}
                isNewChat={id === draftId}
                isPreview={id === preview}
                isReduced={isReduced}
                key={keys.get(id) ?? id}
                width={slot}
                others={ids.filter((other) => other !== id)}
                projects={listed.projects}
                right={ids.slice(index + 1)}
              />
            ))}
          </AnimatePresence>
        )}
      </Reorder.Group>
      <TabButton label="New chat" onClick={newChat} shortcut={newChatKeys}>
        <Plus />
      </TabButton>
      <TabsMenu
        actions={actions}
        chats={listed.chats}
        draftId={draftId}
        ids={ids}
        isReduced={isReduced}
        preview={preview}
        projects={listed.projects}
      />
    </nav>
  )
}

/**
 * The React key of each tab. A preview tab that's replaced in place keeps its
 * key, so it stays one element and only its content changes, instead of one
 * tab folding away while another grows in.
 */
function useTabKeys(
  ids: readonly string[],
  preview: string | undefined
): Map<string, string> {
  const last = useRef<{ keys: Map<string, string>; preview?: string }>({
    keys: new Map(),
  })
  return useMemo(() => {
    const { keys: before, preview: previous } = last.current
    const replaced =
      previous !== undefined &&
      previous !== preview &&
      !ids.includes(previous) &&
      preview !== undefined &&
      !before.has(preview)
        ? before.get(previous)
        : undefined
    const keys = new Map<string, string>()
    const used = new Set<string>()
    // Tabs already shown keep their keys first, so a new tab whose id is a
    // replaced preview's old key can't take it from that tab.
    for (const id of ids) {
      const key = before.get(id) ?? (id === preview ? replaced : undefined)
      if (key === undefined || used.has(key)) continue
      used.add(key)
      keys.set(id, key)
    }
    for (const id of ids) {
      if (keys.has(id)) continue
      let key = id
      for (let n = 2; used.has(key); n++) key = `${id}:${n}`
      used.add(key)
      keys.set(id, key)
    }
    last.current = { keys, preview }
    return keys
  }, [ids, preview])
}

interface TabProps {
  id: string
  /** How wide it is, so six fit in the room there is. */
  width: number
  chat: ListedChat | undefined
  projects: Map<string, ListedProject>
  isCurrent: boolean
  isNewChat: boolean
  isPreview: boolean
  isReduced: boolean
  /** The tabs after it, and every other one, for its menu. */
  right: string[]
  others: string[]
  actions: Actions
}

function ChatTab({
  id,
  chat,
  projects,
  isCurrent,
  isNewChat,
  isPreview,
  isReduced,
  right,
  others,
  width,
  actions: { goTo, close, keep },
}: TabProps) {
  const wasDragged = useRef(false)
  const closeKeys = useShortcutLabel("tabs.close")
  // The chat, not a flag: a replaced preview tab stays this same element.
  const [renaming, setRenaming] = useState<string>()
  const isRenaming = chat !== undefined && renaming === id
  // A draft is named after its text, so only a sent chat has a name to change.
  const canRename = chat !== undefined && !chat.isUnsent
  const view = useTabView(id, chat, projects, isNewChat)
  const transition: Transition = { duration: isReduced ? 0 : 0.2, ease }
  // Its width leads and its content follows, so text never squeezes.
  const grow: Transition = isReduced
    ? { duration: 0 }
    : {
        default: { duration: GROW, ease },
        opacity: { duration: 0.18, ease: "easeOut" },
      }

  return (
    <Reorder.Item
      animate={{ opacity: 1, width }}
      as="li"
      className="relative flex shrink-0"
      data-tab={id}
      // Selecting text in the name mustn't drag the tab.
      dragListener={!isRenaming}
      // Closing folds it away, so the tabs beside it close the gap.
      exit={{
        opacity: 0,
        width: 0,
        pointerEvents: "none",
        transition: isReduced
          ? { duration: 0 }
          : {
              default: { duration: GROW * 0.85, ease },
              opacity: { duration: 0.12, ease: "easeIn" },
            },
      }}
      initial={{ opacity: 0, width: 0 }}
      // Only its place animates; its width follows the row.
      layout="position"
      onDragEnd={() => {
        // The click that ends a drag doesn't open the tab.
        requestAnimationFrame(() => {
          wasDragged.current = false
        })
      }}
      onDragStart={() => {
        wasDragged.current = true
      }}
      transition={grow}
      value={id}
      // A dragged tab lifts above the others.
      whileDrag={{ scale: 1.03, zIndex: 10 }}
    >
      {isRenaming ? (
        <ChatRename
          className="h-7"
          key={id}
          onDone={(next) => {
            if (next) renameChat(id, next)
            setRenaming(undefined)
          }}
          title={chat.title}
        />
      ) : (
        <ContextMenu>
          <ContextMenuTrigger
            className={cn(
              "group/tab relative flex h-7 w-full min-w-0 items-center rounded-lg text-sm transition-colors duration-150 has-[button:focus-visible]:ring-3 has-[button:focus-visible]:ring-ring/50 motion-reduce:transition-none",
              isCurrent
                ? "text-foreground"
                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-0 rounded-lg bg-muted shadow-xs ring-1 ring-foreground/5 transition-[opacity,scale] duration-200 ease-panel motion-reduce:transition-none",
                isCurrent ? "scale-100 opacity-100" : "scale-[0.97] opacity-0"
              )}
            />
            <button
              aria-current={isCurrent ? "page" : undefined}
              aria-description={isPreview ? "Preview tab" : undefined}
              className="relative flex h-full min-w-0 flex-1 cursor-default items-center gap-2 pr-7 pl-2.5 outline-none"
              onAuxClick={(event) => {
                if (event.button !== 1) return
                event.preventDefault()
                void close([id])
              }}
              onClick={() => {
                if (!wasDragged.current && !isCurrent) void goTo(id)
              }}
              onDoubleClick={() => {
                if (canRename && !isPreview) setRenaming(id)
                else keep(id)
              }}
              // A middle click doesn't start the browser's autoscroll.
              onMouseDown={(event) => {
                if (event.button === 1) event.preventDefault()
              }}
              title={[
                isPreview ? `${view.title} (preview)` : view.title,
                view.from && `From ${view.from}`,
              ]
                .filter(Boolean)
                .join("\n")}
              type="button"
            >
              {/* What a replaced preview tab showed slides out as the new one comes in. */}
              <AnimatePresence initial={false} mode="popLayout">
                <motion.span
                  animate={{ opacity: 1, y: 0 }}
                  className="flex min-w-0 flex-1 items-center gap-2"
                  exit={{ opacity: 0, y: -5 }}
                  initial={{ opacity: 0, y: 5 }}
                  key={id}
                  transition={transition}
                >
                  {view.icon}
                  {view.from ? (
                    <span className="flex min-w-0 flex-1 flex-col text-xs leading-3.5">
                      <span className="flex min-w-0">
                        <TabTitle
                          isPreview={isPreview}
                          isReduced={isReduced}
                          title={view.title}
                        />
                      </span>
                      <TabOrigin title={view.from} />
                    </span>
                  ) : (
                    <TabTitle
                      isPreview={isPreview}
                      isReduced={isReduced}
                      title={view.title}
                    />
                  )}
                  {view.trailing}
                </motion.span>
              </AnimatePresence>
            </button>
            <span className="absolute right-1 flex size-5 items-center justify-center">
              <AnimatePresence initial={false}>
                {chat?.isUnread && !isCurrent && (
                  <motion.span
                    animate={{ scale: 1, opacity: 1 }}
                    aria-label="Unread"
                    className="size-2 rounded-full bg-usage group-focus-within/tab:hidden group-hover/tab:hidden"
                    exit={{ scale: 0, opacity: 0 }}
                    initial={{ scale: 0, opacity: 0 }}
                    role="img"
                    transition={transition}
                  />
                )}
              </AnimatePresence>
              <Button
                aria-label={`Close ${view.title}`}
                className={cn(
                  "absolute inset-0 size-5 rounded-md text-muted-foreground transition-[opacity,scale,background-color,color] duration-150 ease-panel hover:bg-foreground/10 hover:text-foreground focus-visible:scale-100 focus-visible:opacity-100 motion-reduce:transition-none",
                  isCurrent
                    ? "scale-100 opacity-100"
                    : "scale-75 opacity-0 group-focus-within/tab:scale-100 group-focus-within/tab:opacity-100 group-hover/tab:scale-100 group-hover/tab:opacity-100"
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
            {isPreview && (
              <>
                <ContextMenuItem onSelect={() => keep(id)}>
                  Keep open
                </ContextMenuItem>
                <ContextMenuSeparator />
              </>
            )}
            {canRename && (
              <>
                <ContextMenuItem onSelect={() => setRenaming(id)}>
                  Rename
                </ContextMenuItem>
                {chatWindowsSupported && (
                  <ContextMenuItem onSelect={() => popOutChat(id)}>
                    Open in new window
                  </ContextMenuItem>
                )}
                {!chat.archivedAt && (
                  <>
                    <SnoozeMenu chat={chat} hasIcons={false} />
                    <ContextMenuItem onSelect={() => openShareDialog(chat)}>
                      Share with guest…
                    </ContextMenuItem>
                  </>
                )}
                <ContextMenuSeparator />
              </>
            )}
            <ContextMenuItem onSelect={() => void close([id])}>
              Close tab
              {closeKeys ? (
                <ContextMenuShortcut>{closeKeys}</ContextMenuShortcut>
              ) : null}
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
      )}
    </Reorder.Item>
  )
}

/**
 * A tab's title. A preview tab's leans like italics, and straightens when the
 * tab is kept. It fades out at the end instead of an ellipsis, like a
 * browser's tab.
 */
function TabTitle({
  title,
  isPreview,
  isReduced,
}: {
  title: string
  isPreview: boolean
  isReduced: boolean
}) {
  return (
    <span className="min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_right,black_calc(100%-1.25rem),transparent)] text-left whitespace-nowrap">
      <motion.span
        animate={{ skewX: isPreview ? PREVIEW_SKEW : 0 }}
        className={cn(
          "inline-block origin-bottom-left transition-opacity duration-200",
          isPreview && "opacity-85"
        )}
        initial={false}
        transition={{ duration: isReduced ? 0 : 0.22, ease }}
      >
        {title}
      </motion.span>
    </span>
  )
}

/** The chat a tab is from, under its title, like on a delegated message. */
function TabOrigin({ title }: { title: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-[10px] leading-3 text-muted-foreground">
      <CornerDownRight aria-hidden="true" className="size-2.5 shrink-0" />
      <span className="truncate">From {title}</span>
    </span>
  )
}

/** A quiet square button after the tabs, with its name in a tooltip. */
function TabButton({
  label,
  shortcut,
  onClick,
  children,
}: {
  label: string
  shortcut?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            className="shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
            onClick={onClick}
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * How many tabs are open, as a small counter that rolls when it changes, and
 * the list of all of them, searchable, to find one the row scrolled away. The
 * search keeps the focus: ↑ and ↓ move through what it finds, Enter opens it.
 * Results fade and slide as they come and go, and the list's height eases to
 * fit them.
 */
function TabsMenu({
  ids,
  preview,
  draftId,
  chats,
  projects,
  isReduced,
  actions,
}: {
  ids: string[]
  preview: string | undefined
  draftId: string
  chats: Map<string, ListedChat>
  projects: Map<string, ListedProject>
  isReduced: boolean
  actions: Actions
}) {
  const [isOpen, setIsOpen] = useState(false)
  const reopenKeys = useShortcutLabel("tabs.reopen")
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const titles = useTabTitles(ids, chats, projects, draftId)
  const found = searchTabs(ids, titles, query)
  const at = Math.min(active, found.length - 1)
  const list = useMeasuredHeight()
  const canReopen = useTabStore((state) => state.closed.length > 0)
  if (ids.length === 0) return null

  const roll: Transition = { duration: isReduced ? 0 : 0.2, ease }
  const choose = (id: string) => {
    setIsOpen(false)
    void actions.goTo(id)
  }
  const move = (by: number) => {
    if (found.length === 0) return
    const next = (at + by + found.length) % found.length
    setActive(next)
    document
      .getElementById(`${listId}-${next}`)
      ?.scrollIntoView({ block: "nearest" })
  }

  return (
    <Popover
      onOpenChange={(open) => {
        setIsOpen(open)
        if (open) {
          setQuery("")
          setActive(Math.max(0, ids.indexOf(actions.current ?? "")))
        }
      }}
      open={isOpen}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  aria-label={`${ids.length} open tabs`}
                  className="shrink-0 gap-1 rounded-lg px-1.5 text-muted-foreground hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground"
                  size="sm"
                  variant="ghost"
                />
              }
            />
          }
        >
          <span className="relative flex h-5 min-w-5 items-center justify-center overflow-hidden rounded-md bg-muted px-1 font-mono text-xs text-foreground tabular-nums">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -10, opacity: 0 }}
                initial={{ y: 10, opacity: 0 }}
                key={ids.length}
                transition={roll}
              >
                {ids.length}
              </motion.span>
            </AnimatePresence>
          </span>
          <ChevronDown
            className={cn(
              "size-3.5 transition-transform duration-200 ease-panel motion-reduce:transition-none",
              isOpen && "rotate-180"
            )}
          />
        </TooltipTrigger>
        <TooltipContent side="bottom">All tabs</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        className="w-80 gap-0 overflow-hidden p-0"
        initialFocus={() => searchRef.current}
        sideOffset={6}
      >
        <div className="flex shrink-0 items-center gap-2 px-3 py-2">
          <Search
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <Input
            aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={isOpen}
            aria-label="Search tabs"
            autoComplete="off"
            className="h-7 border-0 bg-transparent px-0 text-sm shadow-none dark:bg-transparent"
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                move(event.key === "ArrowDown" ? 1 : -1)
              } else if (event.key === "Enter") {
                if (event.nativeEvent.isComposing) return
                event.preventDefault()
                const id = found[at]
                if (id) choose(id)
              }
            }}
            placeholder="Search tabs…"
            ref={searchRef}
            role="combobox"
            spellCheck={false}
            value={query}
          />
          <span
            aria-live="polite"
            className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
          >
            {query.trim() ? `${found.length}/${ids.length}` : ids.length}
          </span>
        </div>
        <Separator />
        <motion.div
          animate={{ height: list.height }}
          className="overflow-hidden"
          initial={false}
          transition={{ duration: isReduced ? 0 : 0.24, ease }}
        >
          <div
            aria-label="Open tabs"
            className="relative max-h-72 scroll-fade overflow-y-auto overscroll-contain p-1.5"
            id={listId}
            ref={list.ref}
            role="listbox"
          >
            <AnimatePresence initial={false} mode="popLayout">
              {found.map((id, index) => (
                <TabsMenuItem
                  actions={actions}
                  chat={chats.get(id)}
                  id={id}
                  isActive={index === at}
                  isCurrent={id === actions.current}
                  isNewChat={id === draftId}
                  isPreview={id === preview}
                  isReduced={isReduced}
                  key={id}
                  onChoose={() => choose(id)}
                  onPoint={() => setActive(index)}
                  optionId={`${listId}-${index}`}
                  projects={projects}
                  query={query}
                  title={titles.get(id) ?? ""}
                />
              ))}
              {found.length === 0 && (
                <motion.p
                  animate={{ opacity: 1 }}
                  className="px-2 py-6 text-center text-sm text-muted-foreground"
                  exit={{ opacity: 0 }}
                  initial={{ opacity: 0 }}
                  key="none"
                  transition={roll}
                >
                  No tabs match “{query.trim()}”
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
        <Separator />
        <div className="flex flex-col p-1.5">
          <Button
            className="justify-start font-normal"
            disabled={!canReopen}
            onClick={() => {
              setIsOpen(false)
              actions.reopen()
            }}
            size="sm"
            variant="ghost"
          >
            <RotateCcw data-icon="inline-start" />
            Reopen closed tab
            {reopenKeys ? <Kbd className="ml-auto">{reopenKeys}</Kbd> : null}
          </Button>
          <Button
            className="justify-start font-normal"
            onClick={() => {
              setIsOpen(false)
              void actions.close(ids)
            }}
            size="sm"
            variant="ghost"
          >
            <X data-icon="inline-start" />
            Close all tabs
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The height an element takes now, followed as its content changes. */
function useMeasuredHeight(): {
  ref: (node: HTMLDivElement | null) => void
  height: number | "auto"
} {
  const [height, setHeight] = useState<number | "auto">("auto")
  const observer = useRef<ResizeObserver>(undefined)
  const ref = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect()
    if (!node) return
    setHeight(node.offsetHeight)
    observer.current = new ResizeObserver(() => setHeight(node.offsetHeight))
    observer.current.observe(node)
  }, [])
  return { ref, height }
}

function TabsMenuItem({
  id,
  chat,
  projects,
  title,
  query,
  optionId,
  isActive,
  isCurrent,
  isNewChat,
  isPreview,
  isReduced,
  onPoint,
  onChoose,
  actions,
}: {
  id: string
  chat: ListedChat | undefined
  projects: Map<string, ListedProject>
  title: string
  query: string
  optionId: string
  isActive: boolean
  isCurrent: boolean
  isNewChat: boolean
  isPreview: boolean
  isReduced: boolean
  onPoint: () => void
  onChoose: () => void
  actions: Actions
}) {
  const view = useTabView(id, chat, projects, isNewChat)
  return (
    <motion.div
      animate={{ opacity: 1, y: 0, scale: 1 }}
      className={cn(
        "group/item flex h-8 items-center gap-2 rounded-lg pr-1 pl-2 text-sm transition-colors duration-100 motion-reduce:transition-none",
        isActive ? "bg-accent text-accent-foreground" : "text-foreground"
      )}
      exit={{ opacity: 0, scale: 0.97 }}
      initial={{ opacity: 0, y: -4, scale: 1 }}
      layout="position"
      onPointerMove={onPoint}
      transition={{ duration: isReduced ? 0 : 0.18, ease }}
    >
      <button
        aria-selected={isCurrent}
        className="flex h-full min-w-0 flex-1 cursor-default items-center gap-2 text-left outline-none"
        id={optionId}
        onClick={onChoose}
        role="option"
        tabIndex={-1}
        title={title}
        type="button"
      >
        {view.icon}
        <span className={cn("min-w-0 flex-1 truncate", isPreview && "italic")}>
          <MatchHighlight query={query} text={title} />
        </span>
        {view.from && (
          <span className="max-w-28 shrink-0 truncate text-xs text-muted-foreground">
            From {view.from}
          </span>
        )}
        {isCurrent && (
          <span
            aria-label="Current"
            className="size-1.5 shrink-0 rounded-full bg-foreground/60"
            role="img"
          />
        )}
      </button>
      <Button
        aria-label={`Close ${title}`}
        className="size-6 shrink-0 rounded-md text-muted-foreground opacity-0 transition-opacity duration-100 group-hover/item:opacity-100 hover:text-foreground focus-visible:opacity-100"
        onClick={() => void actions.close([id])}
        size="icon-xs"
        tabIndex={-1}
        variant="ghost"
      >
        <X className="size-3.5" />
      </Button>
    </motion.div>
  )
}

/** Every tab's title, as its tab shows it, for the search. */
function useTabTitles(
  ids: readonly string[],
  chats: Map<string, ListedChat>,
  projects: Map<string, ListedProject>,
  draftId: string
): Map<string, string> {
  const { accounts } = usePullRequestAccounts()
  const pullRequests = ids.filter(isPullRequestTab)
  const read = useQueries({
    queries: pullRequests.map((id) => {
      const account = accountKeyOf(accounts, id)
      return {
        ...pullRequestOptions(undefined, id, account),
        enabled: isTauri() && Boolean(account),
      }
    }),
  })
  const subagents = useChatStore(
    useShallow(({ chats: open }) =>
      ids.map((id) => {
        const page = readPageTab(id)
        if (page?.kind === "plan") {
          const chat = open[page.chatId]
          return (
            (chat &&
              listPlans(chat.turns).find(({ id }) => id === page.planId)
                ?.title) ??
            "Plan"
          )
        }
        const { chatId, agentId } = parseTab(id)
        if (agentId === undefined) return undefined
        const chat = open[chatId]
        const part = chat ? findSubagentCall(chat, agentId)?.part : undefined
        return part ? subagentTitle(part) : "Subagent"
      })
    )
  )

  const issueAccounts = useIssueAccounts().accounts
  const { terminals } = useTerminals("none")

  const workflowTitles = useWorkflowStore(
    useShallow(({ workflows, runs }) =>
      ids.map((id) => {
        const page = readPageTab(id)
        return page?.kind === "workflow" || page?.kind === "run"
          ? workflowTabTitle(page, workflows, runs)
          : undefined
      })
    )
  )

  const pages = useBrowserStore((state) => state.tabs)

  const titles = new Map<string, string>()
  ids.forEach((id, index) => {
    const page = readPageTab(id)
    if (page?.kind === "docs") titles.set(id, "Knowledge")
    else if (page?.kind === "devices") titles.set(id, "Devices")
    else if (page?.kind === "browser") {
      const tab = pages.find((one) => one.id === page.tabId)
      titles.set(id, tab ? pageName(tab) : "Page")
    } else if (page?.kind === "project") {
      titles.set(id, projects.get(page.projectId)?.name ?? "Project")
    } else if (page?.kind === "terminal") {
      const terminal = terminals.find((one) => one.id === page.terminalId)
      titles.set(id, terminal ? terminalName(terminal) : "Terminal")
    } else if (page?.kind === "workflow" || page?.kind === "run") {
      titles.set(id, workflowTitles[index] ?? "Workflow")
    } else if (isPullRequestTab(id)) {
      const address = readPullRequestUrl(id)
      const account = address ? accountFor(accounts, address) : undefined
      const known =
        read[pullRequests.indexOf(id)]?.data ?? findListed(id, account)
      titles.set(id, known?.title ?? shortName(id))
    } else if (isIssueTab(id)) {
      const account = issueAccountOf(issueAccounts, id)
      const known = findKnownIssue(id, account)
      titles.set(id, known?.title ?? shortIssueName(id))
    } else {
      titles.set(
        id,
        subagents[index] ??
          chats.get(id)?.title ??
          (id === draftId ? "New chat" : "Chat")
      )
    }
  })
  return titles
}

/** What a tab shows: its title, its icon and anything after the title. */
function useTabView(
  id: string,
  chat: ListedChat | undefined,
  projects: Map<string, ListedProject>,
  isNewChat: boolean
): {
  title: string
  icon: ReactNode
  trailing?: ReactNode
  /** The chat it's from, by its title. */
  from?: string
} {
  const subagent = useSubagentTab(id)
  const pullRequest = usePullRequestTab(id)
  const isIssue = isIssueTab(id)
  const issue = useKnownIssue(isIssue ? id : undefined)
  const page = readPageTab(id)
  const { terminals } = useTerminals("none")

  const workflowTitle = useWorkflowStore(({ workflows, runs }) =>
    page?.kind === "workflow" || page?.kind === "run"
      ? workflowTabTitle(page, workflows, runs)
      : undefined
  )
  const run = useWorkflowStore(({ runs }) =>
    page?.kind === "run" ? runs.find(({ id }) => id === page.runId) : undefined
  )

  const planTitle = useChatStore(({ chats }) => {
    if (page?.kind !== "plan") return undefined
    const chat = chats[page.chatId]
    return (
      chat && listPlans(chat.turns).find(({ id }) => id === page.planId)?.title
    )
  })
  const browserPage = useBrowserStore(({ tabs }) =>
    page?.kind === "browser"
      ? tabs.find((one) => one.id === page.tabId)
      : undefined
  )
  const deviceChat = useDeviceSelection(({ chatId }) =>
    page?.kind === "devices" ? chatId : undefined
  )
  const from = useScopeName(browserPage?.chatId ?? deviceChat ?? null)
  if (page?.kind === "browser") {
    return {
      title: browserPage ? pageName(browserPage) : "Page",
      icon: <PageIcon tab={browserPage} />,
      from,
    }
  }
  if (page?.kind === "plan") {
    return {
      title: planTitle ?? "Plan",
      icon: <FileText aria-hidden="true" className="size-3.5 text-link" />,
    }
  }
  if (page?.kind === "terminal") {
    const terminal = terminals.find((one) => one.id === page.terminalId)
    return {
      title: terminal ? terminalName(terminal) : "Terminal",
      icon: <TerminalGlyph className="size-3.5" terminal={terminal} />,
    }
  }
  if (workflowTitle !== undefined) {
    return {
      title: workflowTitle,
      icon: run ? (
        <span className="flex shrink-0 [&_svg]:size-3.5">
          <RunMark run={run} />
        </span>
      ) : (
        <Workflow
          aria-hidden="true"
          className="size-3.5 shrink-0 text-nav-workflows"
        />
      ),
    }
  }
  if (page?.kind === "devices") {
    return {
      title: "Devices",
      icon: (
        <Smartphone
          aria-hidden="true"
          className="size-3.5 shrink-0 text-nav-projects"
        />
      ),
      from,
    }
  }
  if (page?.kind === "docs") {
    return {
      title: "Knowledge",
      icon: (
        <BookOpen
          aria-hidden="true"
          className="size-3.5 shrink-0 text-nav-docs"
        />
      ),
    }
  }
  if (page?.kind === "project") {
    const project = projects.get(page.projectId)
    return {
      title: project?.name ?? "Project",
      icon: project ? (
        <ProjectGlyph className="size-3.5" icon={project.icon} />
      ) : (
        <Box aria-hidden="true" className="size-3.5 shrink-0" />
      ),
    }
  }
  if (pullRequest) {
    return {
      title: pullRequest.title,
      icon: pullRequest.state ? (
        <PullRequestIcon
          mergeable={pullRequest.mergeable}
          state={pullRequest.state}
        />
      ) : (
        <GitPullRequest aria-hidden="true" className="size-3.5 shrink-0" />
      ),
    }
  }
  if (isIssue) {
    return {
      title: issue?.title ?? shortIssueName(id),
      icon: issue ? (
        <IssueStateIcon state={issue.state} />
      ) : (
        <CircleDot aria-hidden="true" className="size-3.5 shrink-0" />
      ),
    }
  }
  if (subagent) {
    return {
      title: subagent.title,
      icon: (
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
      ),
    }
  }
  return {
    title: chat?.title ?? (isNewChat ? "New chat" : "Chat"),
    icon: <TabIcon chat={chat} />,
    trailing: chat && <ChatPullRequestIcon chat={chat} />,
  }
}

/** What the chat is up to, like in the sidebar, or a plain mark when idle. */
function TabIcon({ chat }: { chat: ListedChat | undefined }) {
  if (!chat) {
    return <SquarePen aria-hidden="true" className="size-3.5 shrink-0" />
  }
  if (chat.activity || chat.status) return <ChatActivity chat={chat} />
  if (chat.sideOf) {
    return (
      <MessageCircleQuestion aria-hidden="true" className="size-3.5 shrink-0" />
    )
  }
  return <MessageCircle aria-hidden="true" className="size-3.5 shrink-0" />
}

/** For a pull request's tab: its title and state, or its number until read. */
function usePullRequestTab(
  id: string
):
  | { title: string; state?: PullRequestState; mergeable?: string | null }
  | undefined {
  const isPullRequest = isPullRequestTab(id)
  const { account } = useAccountOf(isPullRequest ? id : undefined)
  const { data } = useQuery({
    ...pullRequestOptions(undefined, id, account?.key),
    enabled: isPullRequest && isTauri() && Boolean(account),
  })
  if (!isPullRequest) return undefined
  // The list knows it before its host answers.
  const known = data ?? findListed(id, account)
  if (known) return known
  return { title: shortName(id) }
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
