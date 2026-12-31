import { Button } from "@repo/ui/components/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Kbd } from "@repo/ui/components/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Separator } from "@repo/ui/components/separator"
import { Switch } from "@repo/ui/components/switch"
import { cn } from "@repo/ui/lib/utils"
import { Check, ChevronDown, Search, Star } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { ModelPickerEmpty } from "@/components/chat/model-picker-empty"
import type { AgentModels } from "@/hooks/agents/use-agent-models"
import { useShortcutLabels } from "@/hooks/shortcuts/use-shortcut"
import {
  changeEffort,
  MAX_MODELS,
  type SeveralModels,
  toggleModel,
} from "@/lib/chat/comparison"
import { matchesModel } from "@/lib/chat/model-search"
import { agentNames, resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import { useOwnerWindow } from "@/lib/chat-windows/context"
import { pickModelIds } from "@/lib/shortcuts/registry"
import { matchesShortcut } from "@/lib/shortcuts/store"
import type { AgentId, ChatModel } from "@/models/chat"

type Filter = "all" | "favorites" | AgentId

const countModels = (count: number) =>
  `${count} ${count === 1 ? "model" : "models"}`

interface Props {
  agents: AgentModels[]
  model: ChatModel | undefined
  effort: string | undefined
  openRequest?: number
  onModelChange: (model: ChatModel) => void
  onEffortChange: (effort: string) => void
  /** Lets several models be chosen at once, as New chat does. */
  several?: SeveralModels
}

/** Picks one of the models the connected CLIs offer, and its reasoning effort. */
export function ModelPicker({
  agents,
  model,
  effort,
  openRequest,
  onModelChange,
  onEffortChange,
  several,
}: Props) {
  const [open, setOpen] = useState(false)
  const noteId = useId()
  const chosen = several?.models
  /** The chosen model whose effort the last column changes. */
  const [focusId, setFocusId] = useState<string>()
  const focused = chosen
    ? (chosen.find((choice) => choice.model.id === focusId) ?? chosen.at(-1))
    : { model, effort }
  const effortModel = focused?.model
  const shownEffort = effortModel && resolveEffort(effortModel, focused?.effort)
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
  // The ones that aren't on this computer are only offered in Settings.
  const installed = agents.filter(({ state }) => state !== "notInstalled")
  const listed = installed.length > 0 ? installed : agents
  const effortLabel = model?.efforts.find(({ id }) => id === effort)?.label
  const triggerLabel = chosen
    ? `${countModels(chosen.length)}: ${chosen.map((choice) => choice.model.name).join(", ")}`
    : model
      ? `Model: ${agentNames[model.agent]}, ${model.name}${effortLabel ? `, ${effortLabel}` : ""}`
      : emptyLabel
  const chosenAgents = [...new Set(chosen?.map((choice) => choice.model.agent))]

  /** Chooses a model, or adds or takes it out when several are chosen. */
  function pick(next: ChatModel): void {
    if (!chosen || !several) {
      onModelChange(next)
      return
    }
    several.onChange(toggleModel(chosen, next))
    setFocusId(next.id)
  }

  /** Sets the effort of the one model, or of the chosen one in focus. */
  function pickEffort(id: string): void {
    if (!chosen || !several) {
      onEffortChange(id)
      return
    }
    if (effortModel) several.onChange(changeEffort(chosen, effortModel.id, id))
  }

  /** Starts choosing several models from the one chosen, or goes back to it. */
  function toggleSeveral(isOn: boolean): void {
    if (!several) return
    if (!isOn) {
      several.onChange(undefined)
      return
    }
    several.onChange(model ? [{ model, effort }] : [])
    setFocusId(model?.id)
  }

  // A chat window has keys of its own.
  const view = useOwnerWindow()
  const pickRef = useRef(pick)
  pickRef.current = pick
  useEffect(() => {
    if (!open) return
    /** Selects a visible model from its shortcut while the picker is open. */
    function onKeyDown(event: KeyboardEvent): void {
      const index = pickModelIds.findIndex((id) => matchesShortcut(event, id))
      const next = visible[index]
      if (!next) return
      event.preventDefault()
      pickRef.current(next)
    }
    view.addEventListener("keydown", onKeyDown)
    return () => view.removeEventListener("keydown", onKeyDown)
  }, [open, visible, view])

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
        aria-label={triggerLabel}
        render={
          <Button
            className="min-w-0 gap-1.5 px-2 font-normal text-muted-foreground"
            size="sm"
            variant="ghost"
          />
        }
      >
        {chosen ? (
          <>
            <span className="flex shrink-0 -space-x-1">
              {chosenAgents.map((agent) => (
                <AgentIcon agent={agent} key={agent} />
              ))}
            </span>
            <span className="truncate">{countModels(chosen.length)}</span>
          </>
        ) : (
          <>
            {model ? <AgentIcon agent={model.agent} /> : null}
            <span className="truncate">
              {model
                ? `${model.name}${effortLabel ? ` ${effortLabel}` : ""}`
                : emptyLabel}
            </span>
          </>
        )}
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
            {listed.map(({ id: agent }) => (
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
            <InputGroup className="h-10 border-0 bg-transparent px-1.5 shadow-none dark:bg-transparent">
              <InputGroupAddon className="pr-0.5">
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search models"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search models..."
                ref={searchRef}
                value={query}
              />
            </InputGroup>
            {several && (
              <div className="flex items-center gap-2 px-3.5 pb-2.5">
                <p
                  className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                  id={noteId}
                >
                  {chosen
                    ? `${chosen.length} of ${MAX_MODELS} chosen. Each gets a chat of its own.`
                    : "Send to several models at once."}
                </p>
                <Switch
                  aria-describedby={noteId}
                  aria-label="Several models"
                  checked={Boolean(chosen)}
                  onCheckedChange={toggleSeveral}
                  size="sm"
                />
              </div>
            )}
            <Separator />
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
                  const choice = chosen?.find((one) => one.model.id === item.id)
                  const selected = chosen
                    ? Boolean(choice)
                    : item.id === model?.id
                  const isFull =
                    !selected && (chosen?.length ?? 0) >= MAX_MODELS
                  const choiceEffort =
                    choice &&
                    item.efforts.find(
                      ({ id }) => id === resolveEffort(item, choice.effort)
                    )?.label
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
                        disabled={isFull}
                        onClick={() => pick(item)}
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
                        {choiceEffort ? (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {choiceEffort}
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
                {effortModel?.name ?? "No model chosen"}
              </p>
            </div>
            {!effortModel?.efforts.length ? (
              <p className="px-2 py-3 text-sm text-muted-foreground">
                No effort setting.
              </p>
            ) : (
              effortModel.efforts.map(({ id, label }) => {
                const selected = (chosen ? shownEffort : effort) === id
                return (
                  <Button
                    aria-pressed={selected}
                    className={cn(
                      "h-auto justify-between rounded-lg px-2 py-1.5 text-left font-normal",
                      selected && "bg-accent text-accent-foreground"
                    )}
                    key={id}
                    onClick={() => pickEffort(id)}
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
