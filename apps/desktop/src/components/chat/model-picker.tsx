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
import { agentNames, models } from "@/lib/chat/options"
import type { AgentId, ChatModel, Effort } from "@/models/chat"

type Filter = "all" | "favorites" | AgentId

interface Props {
  model: ChatModel
  effort: Effort | undefined
  onModelChange: (model: ChatModel) => void
  onEffortChange: (effort: Effort) => void
}

const agents = Object.keys(agentNames) as AgentId[]

/** Lets the user pick a placeholder agent model and supported reasoning effort. */
export function ModelPicker({
  model,
  effort,
  onModelChange,
  onEffortChange,
}: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [favorites, setFavorites] = useState<string[]>([])
  const searchRef = useRef<HTMLInputElement>(null)

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return models.filter((item) => {
      if (filter === "favorites" && !favorites.includes(item.id)) return false
      if (filter !== "all" && filter !== "favorites" && item.agent !== filter)
        return false
      if (!needle) return true
      return (
        item.name.toLowerCase().includes(needle) ||
        agentNames[item.agent].toLowerCase().includes(needle)
      )
    })
  }, [favorites, filter, query])

  useEffect(() => {
    if (!open) return
    /** Selects a visible model from ⌘1–⌘9 while the picker is open. */
    function onKeyDown(event: KeyboardEvent): void {
      if (!event.metaKey && !event.ctrlKey) return
      const index = Number(event.key) - 1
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

  /** Toggles a model in the local favorites list. */
  function toggleFavorite(id: string): void {
    setFavorites((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    )
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        aria-label={`Model: ${agentNames[model.agent]}, ${model.name}${effort ? `, ${effort}` : ""}`}
        render={
          <Button
            className="min-w-0 gap-1.5 px-2 font-normal text-muted-foreground"
            size="sm"
            variant="ghost"
          />
        }
      >
        <AgentIcon agent={model.agent} />
        <span className="truncate">
          {model.name}
          {effort ? ` ${effort}` : ""}
        </span>
        <ChevronDown className="size-3" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(36rem,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0"
        initialFocus={() => searchRef.current}
        side="top"
        sideOffset={8}
      >
        <div className="flex max-h-[min(18rem,var(--available-height))] min-h-0">
          <div className="flex w-11 shrink-0 flex-col items-center gap-1 py-2">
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
            {agents.map((agent) => (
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
            <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
              {visible.length === 0 ? (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                  No models match.
                </p>
              ) : (
                visible.map((item, index) => {
                  const selected = item.id === model.id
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
                        <span className="truncate">{item.name}</span>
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
                        onClick={() => toggleFavorite(item.id)}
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
                      {index < 9 && (
                        <Kbd className="mr-1.5 hidden sm:inline-flex">
                          ⌘{index + 1}
                        </Kbd>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
          <Separator orientation="vertical" />
          <div className="flex w-40 shrink-0 flex-col overflow-y-auto p-2">
            <div className="px-2 py-1.5">
              <p className="text-sm text-muted-foreground">Reasoning</p>
              <p className="truncate text-xs text-muted-foreground">
                {model.name}
              </p>
            </div>
            {model.efforts.length === 0 ? (
              <p className="px-2 py-3 text-sm text-muted-foreground">
                No effort setting.
              </p>
            ) : (
              model.efforts.map((value) => {
                const selected = effort === value
                return (
                  <Button
                    aria-pressed={selected}
                    className={cn(
                      "h-auto justify-between rounded-lg px-2 py-1.5 text-left font-normal",
                      selected && "bg-accent text-accent-foreground"
                    )}
                    key={value}
                    onClick={() => onEffortChange(value)}
                    type="button"
                    variant="ghost"
                  >
                    {value}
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
