import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Separator } from "@repo/ui/components/separator"
import { cn } from "@repo/ui/lib/utils"
import {
  Check,
  ChevronDown,
  Copy,
  GitBranch,
  Plus,
  Search,
  X,
} from "lucide-react"
import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"

import { useVirtualList } from "@/hooks/chat/use-virtual-list"
import {
  filterBranches,
  normalizeBranchName,
  splitBranchMatch,
} from "@/lib/chat/branches"

interface Props {
  branches: readonly string[]
  value: string
  triggerClassName?: string
  onChange: (branch: string) => void
  onCreate: (branch: string) => void
}

const rowHeight = 34
const countFormat = new Intl.NumberFormat()

/** Lets the user search, copy, switch, and create branches at large scale. */
export function BranchPicker({
  branches,
  value,
  triggerClassName,
  onChange,
  onCreate,
}: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [creating, setCreating] = useState(false)
  const [newBranch, setNewBranch] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const [copiedBranch, setCopiedBranch] = useState<string | null>(null)
  const deferredQuery = useDeferredValue(query)
  const searchRef = useRef<HTMLInputElement>(null)
  const createInputRef = useRef<HTMLInputElement>(null)
  const copyTimer = useRef<number | null>(null)
  const listId = useId()

  const { branches: filtered, exactMatch } = useMemo(
    () => filterBranches(branches, deferredQuery, value),
    [branches, deferredQuery, value]
  )

  const clampedActive =
    filtered.length === 0 ? -1 : Math.min(activeIndex, filtered.length - 1)
  const candidate = normalizeBranchName(query)
  const canCreateDirectly =
    filtered.length === 0 &&
    candidate.length > 0 &&
    !exactMatch &&
    !branches.some((item) => item.toLowerCase() === candidate.toLowerCase())
  const isSearching = deferredQuery.trim().length > 0
  const showCount = branches.length > 20 || isSearching

  const {
    containerRef,
    totalHeight,
    startIndex,
    endIndex,
    offsetY,
    onScroll,
    scrollToIndex,
  } = useVirtualList({
    count: filtered.length,
    rowHeight,
    overscan: 6,
    fallbackHeight: 240,
    resetKey: `${open ? "open" : "closed"}:${deferredQuery}`,
  })

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
    }
  }, [])

  useEffect(() => {
    if (creating) createInputRef.current?.focus()
  }, [creating])

  /** Resets transient search and creation state when toggling the popover. */
  function handleOpenChange(next: boolean): void {
    setOpen(next)
    if (!next) return
    setQuery("")
    setCreating(false)
    setNewBranch("")
    setActiveIndex(0)
  }

  /** Selects a branch and closes the popover. */
  function selectBranch(name: string): void {
    onChange(name)
    setOpen(false)
  }

  /** Creates a valid branch name and switches to it. */
  function commitCreate(raw: string): void {
    const normalized = normalizeBranchName(raw)
    if (!normalized) return
    const existing = branches.find(
      (item) => item.toLowerCase() === normalized.toLowerCase()
    )
    if (existing) {
      selectBranch(existing)
      return
    }
    onCreate(normalized)
    setOpen(false)
  }

  /** Handles arrow navigation and Enter selection while typing in search. */
  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "ArrowDown") {
      if (filtered.length === 0) return
      event.preventDefault()
      const next = Math.min(filtered.length - 1, clampedActive + 1)
      setActiveIndex(next)
      scrollToIndex(next)
      return
    }
    if (event.key === "ArrowUp") {
      if (filtered.length === 0) return
      event.preventDefault()
      const next = Math.max(0, clampedActive - 1)
      setActiveIndex(next)
      scrollToIndex(next)
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      if (clampedActive >= 0 && filtered[clampedActive]) {
        selectBranch(filtered[clampedActive])
      } else if (canCreateDirectly) {
        commitCreate(candidate)
      }
    }
  }

  /** Copies a branch name without closing the picker. */
  async function copyBranch(
    event: MouseEvent<HTMLElement>,
    name: string
  ): Promise<void> {
    event.stopPropagation()
    try {
      await navigator.clipboard.writeText(name)
      setCopiedBranch(name)
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopiedBranch(null), 1500)
    } catch {
      // Clipboard access can be unavailable in restricted contexts.
    }
  }

  /** Submits the inline new-branch form. */
  function handleCreateSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    commitCreate(newBranch)
  }

  /** Opens inline branch creation or creates directly when nothing matches. */
  function handleCreateClick(): void {
    if (canCreateDirectly) {
      commitCreate(candidate)
      return
    }
    setCreating(true)
    setNewBranch(candidate)
  }

  const visibleSlice = filtered.slice(startIndex, endIndex)
  const createCandidate = normalizeBranchName(newBranch)

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        aria-label={`Branch: ${value}`}
        render={
          <Button className={triggerClassName} size="sm" variant="ghost" />
        }
      >
        <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate font-mono">{value}</span>
        <ChevronDown className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(20rem,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0"
        initialFocus={() => searchRef.current}
        side="bottom"
        sideOffset={6}
      >
        <div className="flex max-h-[min(22rem,var(--available-height))] min-h-0 flex-col">
          <div className="flex shrink-0 items-center gap-2 px-3 py-2">
            <Search
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <Input
              aria-activedescendant={
                clampedActive >= 0
                  ? `${listId}-opt-${clampedActive}`
                  : undefined
              }
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded={open}
              aria-label="Search branches"
              autoComplete="off"
              className="h-7 border-0 bg-transparent px-0 text-sm shadow-none dark:bg-transparent"
              onChange={(event) => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search branches..."
              ref={searchRef}
              role="combobox"
              spellCheck={false}
              value={query}
            />
            {showCount && (
              <span
                aria-live="polite"
                className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
              >
                {deferredQuery.trim()
                  ? `${countFormat.format(filtered.length)}/${countFormat.format(branches.length)}`
                  : countFormat.format(branches.length)}
              </span>
            )}
            {query && (
              <Button
                aria-label="Clear branch search"
                className="size-6 shrink-0 rounded-md text-muted-foreground"
                onClick={() => {
                  setQuery("")
                  setActiveIndex(0)
                  searchRef.current?.focus()
                }}
                size="icon-xs"
                variant="ghost"
              >
                <X className="size-3.5" />
              </Button>
            )}
          </div>
          <Separator />
          <div
            aria-label="Branches"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
            id={listId}
            onScroll={onScroll}
            ref={containerRef}
            role="listbox"
          >
            {filtered.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">
                No branches match “{query.trim()}”.
              </p>
            ) : (
              <div
                className="relative w-full"
                style={{ height: `${totalHeight}px` }}
              >
                <div
                  className="absolute inset-x-0 top-0"
                  style={{ transform: `translateY(${offsetY}px)` }}
                >
                  {visibleSlice.map((name, offset) => {
                    const index = startIndex + offset
                    const active = index === clampedActive
                    const selected = name === value
                    const copied = copiedBranch === name
                    const segments = splitBranchMatch(name, deferredQuery)

                    return (
                      <div
                        className={cn(
                          "group/branch flex h-[34px] items-center gap-1 rounded-lg px-2 transition-colors duration-100 motion-reduce:transition-none",
                          active && "bg-accent text-accent-foreground"
                        )}
                        key={name}
                      >
                        <button
                          aria-selected={selected}
                          className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left outline-none"
                          id={`${listId}-opt-${index}`}
                          onClick={() => selectBranch(name)}
                          onMouseEnter={() => setActiveIndex(index)}
                          role="option"
                          tabIndex={-1}
                          title={name}
                          type="button"
                        >
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate font-mono text-sm",
                              isSearching && "text-muted-foreground"
                            )}
                          >
                            {segments.map((segment) =>
                              segment.matched ? (
                                <mark
                                  className="bg-transparent font-medium text-foreground"
                                  key={`${name}-${segment.start}`}
                                >
                                  {segment.text}
                                </mark>
                              ) : (
                                <span key={`${name}-${segment.start}`}>
                                  {segment.text}
                                </span>
                              )
                            )}
                          </span>
                          {selected && (
                            <Check
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                          )}
                        </button>
                        <Button
                          aria-label={
                            copied ? `Copied ${name}` : `Copy ${name}`
                          }
                          className={cn(
                            "size-6 shrink-0 rounded-md text-muted-foreground transition-opacity duration-100 hover:text-foreground motion-reduce:transition-none",
                            active || copied
                              ? "opacity-100"
                              : "opacity-0 group-focus-within/branch:opacity-100 group-hover/branch:opacity-100"
                          )}
                          onClick={(event) => void copyBranch(event, name)}
                          onMouseEnter={() => setActiveIndex(index)}
                          size="icon-xs"
                          variant="ghost"
                        >
                          {copied ? (
                            <Check className="size-3.5" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <Separator />
          <div className="shrink-0 p-1.5">
            {creating ? (
              <form
                className="flex items-center gap-1.5 px-1"
                onSubmit={handleCreateSubmit}
              >
                <Input
                  aria-label="New branch name"
                  autoComplete="off"
                  className="h-7 flex-1 border-0 bg-transparent px-1 font-mono text-sm shadow-none dark:bg-transparent"
                  onChange={(event) => setNewBranch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") return
                    event.stopPropagation()
                    setCreating(false)
                    searchRef.current?.focus()
                  }}
                  placeholder="feat/new-branch"
                  ref={createInputRef}
                  spellCheck={false}
                  value={newBranch}
                />
                <Button
                  disabled={!createCandidate}
                  size="xs"
                  type="submit"
                  variant="secondary"
                >
                  Create
                </Button>
              </form>
            ) : (
              <Button
                className="h-8 w-full justify-start gap-2 rounded-lg px-2 font-normal text-foreground"
                onClick={handleCreateClick}
                size="sm"
                variant="ghost"
              >
                <Plus className="size-4 shrink-0 text-muted-foreground" />
                {canCreateDirectly ? (
                  <span className="truncate">
                    Create <span className="font-mono">{candidate}</span>
                  </span>
                ) : (
                  <span>Create Branch</span>
                )}
              </Button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
