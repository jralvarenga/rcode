import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { Kbd } from "@repo/ui/components/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Separator } from "@repo/ui/components/separator"
import { cn } from "@repo/ui/lib/utils"
import { Check, ChevronDown, Search, Star } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { ModelPickerEmpty } from "@/components/chat/model-picker-empty"
import type { AgentModels } from "@/hooks/agents/use-agent-models"
import { useShortcutLabels } from "@/hooks/shortcuts/use-shortcut"
import { matchesModel } from "@/lib/chat/model-search"
import { agentNames } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import { pickModelIds } from "@/lib/shortcuts/registry"
import { matchesShortcut } from "@/lib/shortcuts/store"
import type { AgentId, ChatModel } from "@/models/chat"

type Filter = "all" | "favorites" | AgentId

interface Props {
  agents: AgentModels[]
  model: ChatModel | undefined
  effort: string | undefined
  openRequest?: number
  onModelChange: (model: ChatModel) => void
  onEffortChange: (effort: string) => void
}

/** Picks one of the models the connected CLIs offer, and its reasoning effort. */
export function ModelPicker({
  agents,
  model,
  effort,
  openRequest,
  onModelChange,
  onEffortChange,
}: Props) {
  const [open, setOpen] = useState(false)
  const pickKeys = useShortcutLabels(pickModelIds)
  const previousRequest = useRef(openRequest)
  useEffect(() => {
    if (openRequest !== previousRequest.current) setOpen(true)
    previousRequest.current = openRequest
  }, [openRequest])
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const favoriteModels = usePreferences((state) => state.favoriteModels)
  const favorites = useMemo(
    () => favoriteModels.map(({ id }) => id),
    [favoriteModels]
  )
  const toggleFavorite = usePreferences((state) => state.toggleFavoriteModel)
  const searchRef = useRef<HTMLInputElement>(null)

  const covered = useMemo(
    () =>
      filter === "all" || filter === "favorites"
        ? agents
        : agents.filter(({ id }) => id === filter),
    [agents, filter]
  )
  const visible = useMemo(
    () =>
      covered
        .flatMap(({ models }) => models)
        .filter(
          (item) =>
            (filter !== "favorites" || favorites.includes(item.id)) &&
            matchesModel(item, query)
        ),
    [covered, favorites, filter, query]
  )
  const emptyLabel = agents.some(({ state }) => state === "loading")
    ? "Loading models"
    : "Choose a model"
  const effortLabel = model?.efforts.find(({ id }) => id === effort)?.label

  useEffect(() => {
    if (!open) return
    /** Selects a visible model from its shortcut while the picker is open. */
    function onKeyDown(event: KeyboardEvent): void {
      const index = pickModelIds.findIndex((id) => matchesShortcut(event, id))
      const next = visible[index]
      if (!next) return
      event.preventDefault()
      onModelChange(next)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onModelChange, open, visible])

  /** Resets search and filter whenever the picker opens. */
  function changeOpen(next: boolean): void {
    setOpen(next)
    if (!next) return
    setQuery("")
    setFilter("all")
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        aria-label={
          model
            ? `Model: ${agentNames[model.agent]}, ${model.name}${effortLabel ? `, ${effortLabel}` : ""}`
            : emptyLabel
        }
        render={
          <Button
            className="min-w-0 gap-1.5 px-2 font-normal text-muted-foreground"
            size="sm"
            variant="ghost"
          />
        }
      >
        {model ? <AgentIcon agent={model.agent} /> : null}
        <span className="truncate">
          {model
            ? `${model.name}${effortLabel ? ` ${effortLabel}` : ""}`
            : emptyLabel}
        </span>
        <ChevronDown className="size-3" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="h-72 w-[min(36rem,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0 scheme-light dark:scheme-dark"
        initialFocus={() => searchRef.current}
        side="top"
        sideOffset={8}
      >
        <div className="flex min-h-0 flex-1">
          <div className="no-scrollbar flex w-11 shrink-0 scroll-fade flex-col items-center gap-1 overflow-y-auto py-2">
            <Button
              aria-label="Favorite models"
              aria-pressed={filter === "favorites"}
              className={cn(
                "size-8 rounded-lg",
                filter === "favorites" && "bg-accent text-accent-foreground"
              )}
              onClick={() =>
                setFilter((current) =>
                  current === "favorites" ? "all" : "favorites"
                )
              }
              size="icon-sm"
              variant="ghost"
            >
              <Star className={cn(filter === "favorites" && "fill-current")} />
            </Button>
            <Separator className="my-1 data-horizontal:w-5" />
            {agents.map(({ id: agent }) => (
              <Button
                aria-label={agentNames[agent]}
                aria-pressed={filter === agent}
                className={cn(
                  "size-8 rounded-lg",
                  filter === agent && "bg-accent text-accent-foreground"
                )}
                key={agent}
                onClick={() =>
                  setFilter((current) => (current === agent ? "all" : agent))
                }
                size="icon-sm"
                variant="ghost"
              >
                <AgentIcon agent={agent} />
              </Button>
            ))}
          </div>
          <Separator orientation="vertical" />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-2 px-3 pt-2">
              <Search
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <Input
                aria-label="Search models"
                className="h-8 border-0 bg-transparent px-0 shadow-none dark:bg-transparent"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search models..."
                ref={searchRef}
                value={query}
              />
            </div>
            <Separator className="mt-2" />
            <div className="flex min-h-0 flex-1 scroll-fade flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
              {visible.length === 0 ? (
                <ModelPickerEmpty
                  agents={covered}
                  hasNoFavorites={
                    filter === "favorites" && favorites.length === 0
                  }
                  isFiltered={covered.some(({ models }) => models.length > 0)}
                />
              ) : (
                visible.map((item, index) => {
                  const selected = item.id === model?.id
                  const favorite = favorites.includes(item.id)
                  return (
                    <div
                      className={cn(
                        "flex items-center rounded-lg",
                        selected && "bg-accent text-accent-foreground"
                      )}
                      key={item.id}
                    >
                      <Button
                        aria-pressed={selected}
                        className="h-auto min-w-0 flex-1 justify-start gap-2 rounded-lg px-2 py-1.5 text-left font-normal"
                        onClick={() => onModelChange(item)}
                        type="button"
                        variant="ghost"
                      >
                        <AgentIcon agent={item.agent} />
                        <span className="truncate" title={item.name}>
                          {item.name}
                        </span>
                        {item.note ? (
                          <span className="truncate text-xs text-muted-foreground">
                            {item.note}
                          </span>
                        ) : null}
                        {selected && <Check className="size-3.5 shrink-0" />}
                      </Button>
                      <Button
                        aria-label={
                          favorite
                            ? `Remove ${item.name} from favorites`
                            : `Add ${item.name} to favorites`
                        }
                        aria-pressed={favorite}
                        className="size-7 text-muted-foreground"
                        onClick={() => toggleFavorite(item)}
                        size="icon-xs"
                        variant="ghost"
                      >
                        <Star
                          className={cn(
                            "size-3.5",
                            favorite && "fill-current text-foreground"
                          )}
                        />
                      </Button>
                      {pickKeys[index] && (
                        <Kbd className="mr-1.5 hidden sm:inline-flex">
                          {pickKeys[index]}
                        </Kbd>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
          <Separator orientation="vertical" />
          <div className="flex w-40 shrink-0 scroll-fade flex-col overflow-y-auto p-2">
            <div className="px-2 py-1.5">
              <p className="text-sm text-muted-foreground">Reasoning</p>
              <p className="truncate text-xs text-muted-foreground">
                {model?.name ?? "No model chosen"}
              </p>
            </div>
            {!model?.efforts.length ? (
              <p className="px-2 py-3 text-sm text-muted-foreground">
                No effort setting.
              </p>
            ) : (
              model.efforts.map(({ id, label }) => {
                const selected = effort === id
                return (
                  <Button
                    aria-pressed={selected}
                    className={cn(
                      "h-auto justify-between rounded-lg px-2 py-1.5 text-left font-normal",
                      selected && "bg-accent text-accent-foreground"
                    )}
                    key={id}
                    onClick={() => onEffortChange(id)}
                    type="button"
                    variant="ghost"
                  >
                    {label}
                    {selected && <Check className="size-3.5" />}
                  </Button>
                )
              })
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
