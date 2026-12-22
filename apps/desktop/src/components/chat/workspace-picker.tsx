import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Separator } from "@repo/ui/components/separator"
import { cn } from "@repo/ui/lib/utils"
import { BookOpen, Box, Check, ChevronDown, Search, X } from "lucide-react"
import { Fragment, type KeyboardEvent, useId, useRef, useState } from "react"

import { MatchHighlight } from "@/components/chat/match-highlight"
import {
  searchWorkspaces,
  type Workspace,
  type WorkspaceKind,
} from "@/lib/chat/workspaces"

const icons = { project: Box, docs: BookOpen } satisfies Record<
  WorkspaceKind,
  typeof Box
>

const kindNames: Record<WorkspaceKind, string> = {
  project: "Project",
  docs: "Docs",
}

interface Props {
  value: Workspace
  triggerClassName?: string
  onChange: (workspace: Workspace) => void
}

/** Searches projects and docs vaults, each under its own heading. */
export function WorkspacePicker({ value, triggerClassName, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const listId = useId()

  const groups = searchWorkspaces(query)
  const results = groups.flatMap(({ items }) => items)
  const active = Math.min(activeIndex, results.length - 1)
  const isSearching = query.trim().length > 0
  const TriggerIcon = icons[value.kind]

  const optionId = (index: number) => `${listId}-opt-${index}`

  /** Starts every visit with an empty search on the current workspace. */
  function handleOpenChange(next: boolean): void {
    setOpen(next)
    if (!next) return
    setQuery("")
    const all = searchWorkspaces("").flatMap(({ items }) => items)
    setActiveIndex(Math.max(0, all.findIndex(isCurrent)))
  }

  function isCurrent({ kind, name }: Workspace): boolean {
    return kind === value.kind && name === value.name
  }

  function search(next: string): void {
    setQuery(next)
    setActiveIndex(0)
  }

  function choose(workspace: Workspace): void {
    onChange(workspace)
    setOpen(false)
  }

  /** Moves through both groups as one list and picks with Enter. */
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step) {
      event.preventDefault()
      const next = Math.max(0, Math.min(results.length - 1, active + step))
      setActiveIndex(next)
      document
        .getElementById(optionId(next))
        ?.scrollIntoView({ block: "nearest" })
    } else if (event.key === "Enter") {
      event.preventDefault()
      const workspace = results[active]
      if (workspace) choose(workspace)
    }
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        aria-label={`${kindNames[value.kind]}: ${value.name}`}
        render={
          <Button className={triggerClassName} size="sm" variant="ghost" />
        }
      >
        <TriggerIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{value.name}</span>
        <ChevronDown className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="h-80 w-[min(20rem,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0"
        initialFocus={() => searchRef.current}
        side="bottom"
        sideOffset={6}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 px-3 py-2">
            <Search
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <Input
              aria-activedescendant={active >= 0 ? optionId(active) : undefined}
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded={open}
              aria-label="Search projects and docs"
              autoComplete="off"
              className="h-7 border-0 bg-transparent px-0 text-sm shadow-none dark:bg-transparent"
              onChange={(event) => search(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Search projects and docs..."
              ref={searchRef}
              role="combobox"
              spellCheck={false}
              value={query}
            />
            {query && (
              <Button
                aria-label="Clear search"
                className="size-6 shrink-0 rounded-md text-muted-foreground"
                onClick={() => {
                  search("")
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
            aria-label="Projects and docs"
            className="min-h-0 flex-1 scroll-fade overflow-y-auto overscroll-contain p-1.5 scheme-light dark:scheme-dark"
            id={listId}
            role="listbox"
          >
            {results.length === 0 && (
              <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">
                No projects or docs match “{query.trim()}”.
              </p>
            )}
            {groups.map(({ kind, label, items }, groupIndex) => {
              const Icon = icons[kind]
              return (
                <Fragment key={kind}>
                  {groupIndex > 0 && (
                    <Separator className="-mx-1.5 my-1.5 data-horizontal:w-auto" />
                  )}
                  {/* biome-ignore lint/a11y/useSemanticElements: a listbox groups its options with role="group" */}
                  <div aria-labelledby={`${listId}-${kind}`} role="group">
                    <p
                      className="px-2 py-1 text-xs font-medium text-muted-foreground"
                      id={`${listId}-${kind}`}
                    >
                      {label}
                    </p>
                    {items.map((item) => {
                      const index = results.indexOf(item)
                      const selected = isCurrent(item)
                      return (
                        <button
                          aria-selected={selected}
                          className={cn(
                            "flex h-[34px] w-full items-center gap-2 rounded-lg px-2 text-left text-sm transition-colors duration-100 outline-none motion-reduce:transition-none",
                            index === active &&
                              "bg-accent text-accent-foreground"
                          )}
                          id={optionId(index)}
                          key={item.name}
                          onClick={() => choose(item)}
                          onMouseEnter={() => setActiveIndex(index)}
                          role="option"
                          tabIndex={-1}
                          title={item.name}
                          type="button"
                        >
                          <Icon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate",
                              isSearching && "text-muted-foreground"
                            )}
                          >
                            <MatchHighlight query={query} text={item.name} />
                          </span>
                          {selected && (
                            <Check
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </Fragment>
              )
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
