import { Popover, PopoverContent } from "@repo/ui/components/popover"
import { cn } from "@repo/ui/lib/utils"
import {
  Archive,
  ArrowLeft,
  Box,
  ChevronRight,
  FileSearch,
  KeyRound,
  Link,
  MessageCircleQuestion,
  MessagesSquare,
  Paperclip,
  type Plus,
  ScanLine,
  Search,
  Terminal,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import {
  memo,
  type RefObject,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  ReferenceIcon,
  referenceColors,
  referenceLabel,
} from "@/components/chat/composer-reference"
import {
  useAgentExtras,
  useAgentServers,
} from "@/hooks/agents/use-agent-extras"
import {
  searchWorkspaceFiles,
  useWorkspaceFiles,
} from "@/hooks/chat/use-workspace-files"
import { useHandler } from "@/hooks/use-handler"
import { findByTitle, listReadable } from "@/lib/chat/find-chats"
import { modeMentions } from "@/lib/chat/mentions"
import { agentNames } from "@/lib/chat/options"
import { foldText } from "@/lib/palette/match"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import type { AgentCommand } from "@/models/agents/extras"
import type { AgentId, Mention } from "@/models/chat"

/** Most chats offered for what is written. */
const MAX_CHATS = 5
/** Most files offered before them. */
const MAX_NAMED_FILES = 5

export type PickerView =
  "menu" | "files" | "skills" | "commands" | "servers" | "plugins"
export type PickerAction =
  | "attach"
  | "captureWindow"
  | "secret"
  | "model"
  | "archive"
  | "newChat"
  | "sideChat"
export type PickerRow = {
  key: string
  label: string
  detail?: string | null
  source?: string | null
  group?: string
  icon?: typeof Plus
  iconColor?: string
  mention?: Mention
  view?: PickerView
  action?: PickerAction
}

const modes: PickerRow[] = [
  {
    key: "plan",
    label: "Plan",
    detail: "Write an implementation plan",
    mention: modeMentions.plan,
  },
  {
    key: "ask",
    label: "Ask",
    detail: "Answer without making edits",
    mention: modeMentions.ask,
  },
  {
    key: "goal",
    label: "Goal",
    detail: "Set a goal to keep pursuing",
    mention: modeMentions.goal,
  },
]
const mcpEntry: PickerRow = {
  key: "servers",
  label: "MCP",
  detail: "Show MCP servers",
  view: "servers",
  icon: Link,
  iconColor: referenceColors.server,
}
const entries: PickerRow[] = [
  {
    key: "skills",
    label: "Skill",
    detail: "Choose a skill",
    view: "skills",
    icon: Box,
    iconColor: referenceColors.skill,
  },
  {
    key: "files",
    label: "Files",
    detail: "Reference a workspace path",
    view: "files",
    icon: FileSearch,
    iconColor: referenceColors.file,
  },
  {
    key: "attach",
    label: "Attach files or images",
    action: "attach",
    icon: Paperclip,
    iconColor: referenceColors.attach,
  },
  mcpEntry,
]
const secretEntry: PickerRow = {
  key: "secret",
  label: "Add a secret",
  detail: "Kept out of the message",
  action: "secret",
  icon: KeyRound,
  iconColor: "text-warning",
}
const serverLabels = {
  connected: "Connected",
  needsSignIn: "Needs sign-in",
  failed: "Connection failed",
  disabled: "Disabled",
  unknown: "Configured",
}

interface Options {
  agent?: AgentId
  folder?: string
  commands?: AgentCommand[]
  view?: PickerView
  query: string
  canArchive: boolean
  /** Whether the plus menu offers to add a secret. */
  canAddSecret?: boolean
  canCaptureWindow?: boolean
  /** Whether `/btw` opens a side chat, which needs a sent message. */
  canSideChat?: boolean
  /** The chat being written in, which isn't offered. */
  chatId?: string
  /** Whether `@` was typed, which finds chats along with files. */
  isTyped: boolean
}

/** Resolves picker rows from the selected CLI and checkout. */
export function useComposerRows({
  agent,
  folder,
  commands,
  view,
  query,
  canArchive,
  canAddSecret = false,
  canCaptureWindow = false,
  canSideChat = false,
  chatId,
  isTyped,
}: Options) {
  const projects = useProjectStore((state) => state.projects)
  const extras = useAgentExtras(
    agent,
    folder,
    Boolean(view && view !== "files" && view !== "servers")
  )
  const servers = useAgentServers(agent, folder, view === "servers")
  const files = useWorkspaceFiles(folder, view === "files")
  const deferredQuery = useDeferredValue(query)
  const found = useMemo(
    () =>
      view === "files"
        ? searchWorkspaceFiles(files.data ?? [], deferredQuery)
        : [],
    [view, files.data, deferredQuery]
  )
  const offersChats = view === "menu" || (view === "files" && isTyped)
  const chats = useMemo(
    () =>
      offersChats
        ? findByTitle(listReadable(chatId), deferredQuery).slice(0, MAX_CHATS)
        : [],
    [offersChats, chatId, deferredQuery]
  )
  // Made only when what they show changes, so moving through them or typing
  // in the composer doesn't make hundreds of rows again.
  const serverList = servers.data
  const extrasData = extras.data
  const rows = useMemo(() => {
    const chatRows = chats.map(
      ({ id, title, folder }): PickerRow => ({
        key: `chat:${id}`,
        label: title,
        detail: findProject(projects, folder)?.name,
        source: "Chat",
        group: "Chats",
        mention: { kind: "chat", id, name: title },
      })
    )
    const skills = (extrasData?.skills ?? []).map(
      ({ name, path, description }): PickerRow => {
        const source = name.includes(":")
          ? name.split(":")[0]
          : path?.match(/\/plugins\/cache\/[^/]+\/([^/]+)/)?.[1]
        return {
          key: `skill:${path ?? name}`,
          label: referenceLabel(name),
          detail: description,
          source: source ? `From ${referenceLabel(source)}` : "Local skill",
          mention: {
            kind: "skill",
            id: path ?? name,
            name,
            agent,
            path: path ?? undefined,
          },
          group: "Skills",
        }
      }
    )
    const plugins = (extrasData?.plugins ?? []).map(
      ({ id, name, description, icon, iconDark }): PickerRow => ({
        key: `plugin:${id}`,
        label: name,
        detail: description,
        group: "Plugins",
        mention: {
          kind: "plugin",
          id,
          name,
          agent,
          icon: icon ?? undefined,
          iconDark: iconDark ?? undefined,
        },
      })
    )
    const availableModes = modes.filter(
      ({ key }) =>
        key !== "goal" ||
        agent === "openai" ||
        agent === "claude" ||
        commands?.some(({ name }) => name.replace(/^\//, "") === "goal")
    )
    const nativeCommands = new Map(
      [
        ...(extrasData?.commands ?? []),
        ...(commands ?? []),
        ...(agent === "openai" && canArchive
          ? [{ name: "compact", description: "Compact this chat’s context" }]
          : []),
      ].map(
        ({ name, description }) =>
          [name.replace(/^\//, ""), description] as const
      )
    )
    const slash = (
      [
        ...(canArchive
          ? [
              {
                key: "archive",
                label: "Archive",
                detail: "Archive this chat",
                action: "archive" as const,
                icon: Archive,
              },
            ]
          : []),
        ...availableModes,
        mcpEntry,
        {
          key: "model",
          label: "Model",
          detail: "Choose a model",
          action: "model",
          icon: ChevronRight,
        },
        ...(canSideChat
          ? [
              {
                key: "btw",
                label: "Side chat",
                detail: "Ask about this chat without interrupting it",
                source: "/btw",
                action: "sideChat" as const,
                icon: MessageCircleQuestion,
              },
            ]
          : []),
        {
          key: "new",
          label: "New chat",
          detail: "Open a chat in this workspace",
          action: "newChat",
          icon: MessagesSquare,
        },
        ...Array.from(nativeCommands)
          .filter(
            ([name]) =>
              ![
                "plan",
                "ask",
                "archive",
                "goal",
                "mcp",
                "model",
                "new",
                "help",
                // rcode's own side chat, never sent to the agent.
                "btw",
              ].includes(name)
          )
          .map(
            ([name, description]): PickerRow => ({
              key: `command:${name}`,
              label: referenceLabel(name),
              detail: description,
              source: `/${name}`,
              mention: { kind: "command", id: name, name, agent },
              icon: Terminal,
            })
          ),
      ] satisfies PickerRow[]
    ).sort((a, b) => a.label.localeCompare(b.label))
    const fileRows = found.map((path): PickerRow => {
      const parts = path.replace(/\/$/, "").split("/")
      const label = parts.pop() ?? path
      return {
        key: path,
        label,
        detail: parts.join("/"),
        mention: { kind: "file", id: path, name: path },
      }
    })
    const start = deferredQuery.toLowerCase().trim()
    const namedFiles = fileRows
      .slice(0, MAX_NAMED_FILES)
      .filter(({ label }) => label.toLowerCase().startsWith(start)).length
    const rowsForView = {
      menu: [
        ...availableModes,
        ...entries,
        ...(canCaptureWindow
          ? [
              {
                key: "captureWindow",
                label: "Capture a window",
                icon: ScanLine,
                action: "captureWindow" as const,
              },
            ]
          : []),
        ...(canAddSecret ? [secretEntry] : []),
        ...plugins,
        ...(query.trim() ? [...skills, ...chatRows] : []),
      ],
      skills,
      plugins,
      commands: slash,
      servers: (serverList ?? []).map(
        ({ name, status, host }): PickerRow => ({
          key: `server:${name}`,
          label: name,
          detail: host,
          source: serverLabels[status],
          mention: { kind: "server", id: name, name, agent },
        })
      ),
      // The files named like it first, so a chat is never picked in their place.
      files: [
        ...fileRows.slice(0, namedFiles),
        ...chatRows,
        ...fileRows.slice(namedFiles),
      ],
    }
    const filtered = view ? rowsForView[view] : []
    const normalized = foldText(query).trim()
    const words = normalized.split(/\s+/)
    const ranked =
      view === "files" || !normalized
        ? filtered
        : filtered
            .map((row) => {
              const names = [
                row.label,
                row.mention?.name,
                row.source?.replace(/^\//, ""),
              ]
                .filter((name) => name !== undefined)
                .map(foldText)
              const searchable = [...names, foldText(row.detail ?? "")].join(
                " "
              )
              if (!words.every((word) => searchable.includes(word)))
                return undefined
              const rank = names.includes(normalized)
                ? 0
                : names.some((name) => name.startsWith(normalized))
                  ? 1
                  : words.every((word) =>
                        names.some((name) => name.includes(word))
                      )
                    ? 2
                    : 3
              return { row, rank }
            })
            .filter((match) => match !== undefined)
            .sort((a, b) => a.rank - b.rank)
            .map(({ row }) => row)
    return ranked
  }, [
    agent,
    canAddSecret,
    canArchive,
    canCaptureWindow,
    canSideChat,
    chats,
    commands,
    deferredQuery,
    extrasData,
    found,
    projects,
    query,
    serverList,
    view,
  ])
  const request =
    view === "files" ? files : view === "servers" ? servers : extras
  const empty =
    view === "files" && !folder
      ? "Choose a workspace to search its files."
      : view !== "files" && !agent
        ? "Choose a provider first."
        : request.isFetching
          ? "Loading…"
          : request.isError
            ? "Couldn’t read this list."
            : query
              ? "No matches."
              : view === "commands"
                ? "No commands available."
                : view === "files"
                  ? "No workspace paths found."
                  : `No ${view === "servers" ? "MCP servers" : view} reported by ${agent ? agentNames[agent] : "the provider"}.`
  return {
    rows,
    empty,
    retry: request.isError ? () => void request.refetch() : undefined,
  }
}

interface Props {
  anchor: RefObject<HTMLDivElement | null>
  active: number
  empty: string
  id: string
  query: string
  rows: PickerRow[]
  search: boolean
  view?: PickerView
  onBack: () => void
  onClose: () => void
  onHover: (index: number) => void
  onPick: (row: PickerRow) => void
  onQuery: (text: string) => void
  onKeyDown: React.KeyboardEventHandler<HTMLInputElement>
  retry?: () => void
}

/** A keyboard-driven list aligned with the composer in the active Tauri window. */
export function ComposerPicker({
  anchor,
  active,
  empty,
  id,
  query,
  rows,
  search,
  view,
  onBack,
  onClose,
  onHover,
  onPick,
  onQuery,
  onKeyDown,
  retry,
}: Props) {
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const reduceMotion = useReducedMotion()
  const [height, setHeight] = useState<number>()
  const isOpen = Boolean(view)
  const [placement, setPlacement] = useState<{
    side: "top" | "bottom"
    height: number
  }>({
    side: "top",
    height: 288,
  })
  const listLimit = Math.max(
    0,
    placement.height -
      (search ? 58 : 16) -
      (retry && rows.length === 0 ? 28 : 0)
  )
  const activeId = rows[active] ? `${id}-${active}` : undefined
  const activeKey = rows[active]?.key
  // Kept the same, so a row only renders again when it changes.
  const pick = useHandler(onPick)
  const hover = useHandler(onHover)

  useLayoutEffect(() => {
    const node = anchor.current
    if (!isOpen || !node) return
    const bounds = node.getBoundingClientRect()
    // A chat window has a height of its own.
    const view = node.ownerDocument.defaultView ?? window
    const side =
      bounds.top >= 220 || bounds.top >= view.innerHeight - bounds.bottom
        ? "top"
        : "bottom"
    const measure = () => {
      const bounds = node.getBoundingClientRect()
      const space =
        side === "top" ? bounds.top : view.innerHeight - bounds.bottom
      setPlacement({ side, height: Math.max(0, Math.min(space - 20, 384)) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    view.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      view.removeEventListener("resize", measure)
    }
  }, [anchor, isOpen])

  useLayoutEffect(() => {
    const node = content.current
    if (!node || !view) return
    // Measure the unsized contents so updates don't interrupt the scroll container.
    const measure = () => setHeight(Math.min(node.offsetHeight, listLimit))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [listLimit, view])

  useLayoutEffect(() => {
    if (view && search) input.current?.focus({ preventScroll: true })
  }, [search, view])

  // biome-ignore lint/correctness/useExhaustiveDependencies: each query starts at the top of the new result list.
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query, view])

  useLayoutEffect(() => {
    const viewport = list.current
    const option = activeId && document.getElementById(activeId)
    if (!activeKey || !viewport || !option || !viewport.contains(option)) return
    const bounds = viewport.getBoundingClientRect()
    const item = option.getBoundingClientRect()
    if (item.top < bounds.top) viewport.scrollTop += item.top - bounds.top
    if (item.bottom > bounds.bottom)
      viewport.scrollTop += item.bottom - bounds.bottom
  }, [activeId, activeKey])

  return (
    <Popover
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <PopoverContent
        align="start"
        anchor={anchor.current}
        className="max-h-[min(24rem,var(--available-height))] w-(--anchor-width) gap-0 rounded-2xl bg-popover/95 p-1.5"
        finalFocus="none"
        initialFocus="none"
        side={placement.side}
        sideOffset={8}
        style={{
          maxHeight: `min(${placement.height}px, var(--available-height))`,
        }}
      >
        {search && (
          <div className="mb-1 flex shrink-0 items-center gap-2 border-b px-2 pb-1.5 text-muted-foreground">
            {view !== "menu" ? (
              <button
                aria-label="Back to composer options"
                className="rounded-md p-1 hover:bg-accent hover:text-foreground"
                onClick={onBack}
                type="button"
              >
                <ArrowLeft className="size-4" />
              </button>
            ) : (
              <Search className="ml-1 size-4" />
            )}
            <input
              aria-activedescendant={activeId}
              aria-autocomplete="list"
              aria-controls={id}
              aria-expanded="true"
              aria-label="Search composer options"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-7 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
              onChange={(event) => onQuery(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={
                view === "menu"
                  ? "Search skills, plugins, chats…"
                  : `Search ${view === "servers" ? "MCP servers" : view}…`
              }
              ref={input}
              role="combobox"
              value={query}
            />
          </div>
        )}
        <div
          aria-label={view === "menu" ? "Composer options" : view}
          className="min-h-0 shrink overflow-y-auto overscroll-contain transition-[height] duration-250 ease-panel motion-reduce:transition-none"
          id={id}
          ref={list}
          role="listbox"
          style={{ height }}
        >
          <motion.div
            key={view}
            ref={content}
            initial={
              reduceMotion
                ? false
                : { opacity: 0, x: search && view !== "menu" ? 6 : -4 }
            }
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.19, ease }}
          >
            {rows.map((row, index) => (
              <PickerOption
                animates={!reduceMotion && index < 12}
                fadesIn={!reduceMotion && Boolean(query) && index < 12}
                id={`${id}-${index}`}
                index={index}
                isActive={index === active}
                key={row.key}
                onHover={hover}
                onPick={pick}
                row={row}
                showsGroup={
                  Boolean(row.group) &&
                  view === "menu" &&
                  row.group !== rows[index - 1]?.group
                }
              />
            ))}
            {rows.length === 0 && (
              <div
                className="px-3 py-2 text-sm text-muted-foreground"
                role="status"
              >
                {empty}
              </div>
            )}
          </motion.div>
        </div>
        {rows.length === 0 && retry && (
          <button
            className="self-start px-3 pb-2 text-sm text-link"
            onClick={retry}
            type="button"
          >
            Retry
          </button>
        )}
      </PopoverContent>
    </Popover>
  )
}

const ease = [0.32, 0.72, 0, 1] as const

interface OptionProps {
  row: PickerRow
  index: number
  id: string
  isActive: boolean
  showsGroup: boolean
  /** Whether it slides to its place when the rows above it change. */
  animates: boolean
  /** Whether it fades in when it appears. */
  fadesIn: boolean
  onHover: (index: number) => void
  onPick: (row: PickerRow) => void
}

/** One row of the picker, which renders again only when it changes. */
const PickerOption = memo(function PickerOption({
  row,
  index,
  id,
  isActive,
  showsGroup,
  animates,
  fadesIn,
  onHover,
  onPick,
}: OptionProps) {
  const Icon = row.icon
  return (
    <motion.div
      layout={animates ? "position" : false}
      role="presentation"
      initial={fadesIn ? { opacity: 0.55 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.17, ease }}
    >
      {showsGroup && (
        <div className="px-2.5 pt-2 pb-0.5 text-xs text-muted-foreground">
          {row.group}
        </div>
      )}
      <button
        aria-selected={isActive}
        className={cn(
          "flex h-8 w-full cursor-default items-center gap-2 rounded-lg px-2.5 text-left text-sm transition-colors duration-150 ease-panel motion-reduce:transition-none",
          isActive && "bg-accent text-accent-foreground"
        )}
        data-active={isActive}
        id={id}
        onClick={() => onPick(row)}
        onMouseMove={() => onHover(index)}
        onPointerDown={(event) => event.preventDefault()}
        role="option"
        tabIndex={-1}
        type="button"
      >
        {row.mention ? (
          <ReferenceIcon mention={row.mention} />
        ) : (
          Icon && (
            <Icon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                row.iconColor ?? "text-muted-foreground"
              )}
            />
          )
        )}
        <span className="max-w-[60%] shrink-0 truncate">{row.label}</span>
        {row.detail && (
          <span className="min-w-0 truncate text-muted-foreground">
            {row.detail}
          </span>
        )}
        {row.source && (
          <span className="ml-auto max-w-[32%] shrink-0 truncate pl-2 text-xs text-muted-foreground">
            {row.source}
          </span>
        )}
        {(row.view || row.action === "model") && (
          <ChevronRight
            aria-hidden="true"
            className="ml-auto size-3.5 shrink-0 text-muted-foreground"
          />
        )}
      </button>
    </motion.div>
  )
})
