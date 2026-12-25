import { Button } from "@repo/ui/components/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { cn } from "@repo/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import {
  ArrowLeft,
  Bug,
  FileText,
  Pencil,
  Search,
  Sparkles,
  Wrench,
  X,
} from "lucide-react"
import { type CSSProperties, useDeferredValue, useMemo, useState } from "react"
import { z } from "zod"

import { Markdown } from "@/components/chat/reply/markdown"
import {
  communityColor,
  findNodes,
  type KnowledgeGraph as GraphData,
  type GraphNode,
  nodeKind,
  visibleGraph,
} from "@/lib/context/graph"
import { callDesktop } from "@/lib/desktop"
import { GraphCanvas } from "./graph-canvas"

export function KnowledgeGraph({
  graph,
  mapId,
  revision,
}: {
  graph: GraphData
  mapId: string
  revision?: number
}) {
  const [hidden, setHidden] = useState<Set<number>>(new Set())
  const [highlight, setHighlight] = useState<number>()
  const [selected, setSelected] = useState<string>()
  const [query, setQuery] = useState("")
  const search = useDeferredValue(query.trim())
  const results = useMemo(() => findNodes(graph, search), [graph, search])
  const colors = useMemo(
    () => new Map(graph.communities.map(({ id }, index) => [id, index])),
    [graph]
  )
  const names = useMemo(
    () => new Map(graph.communities.map(({ id, name }) => [id, name])),
    [graph]
  )
  const overview = useMemo(() => visibleGraph(graph, hidden), [graph, hidden])
  const shown = useMemo(
    () =>
      selected && !overview.nodes.some(({ id }) => id === selected)
        ? visibleGraph(graph, hidden, selected)
        : overview,
    [graph, hidden, overview, selected]
  )
  const active = selected ? graph.byId.get(selected) : undefined

  function select(id?: string) {
    const node = id ? graph.byId.get(id) : undefined
    if (node && hidden.has(node.community)) {
      setHidden((previous) => {
        const next = new Set(previous)
        next.delete(node.community)
        return next
      })
    }
    setSelected(id)
    setHighlight(undefined)
    setQuery("")
  }

  /** A click shows or hides one community, and ⌥-click shows it alone. */
  function toggle(id: number, isAlone: boolean) {
    setHidden((previous) => {
      if (isAlone)
        return new Set(
          graph.communities.map((group) => group.id).filter((c) => c !== id)
        )
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    if (active && active.community !== id && isAlone) setSelected(undefined)
    if (active?.community === id && !hidden.has(id) && !isAlone)
      setSelected(undefined)
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden border-t">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <GraphCanvas
          colors={colors}
          highlight={highlight}
          links={shown.links}
          names={names}
          nodes={shown.nodes}
          onSelect={select}
          selected={selected}
        />
      </div>

      <aside
        aria-label="Explore the graph"
        className="flex w-56 shrink-0 flex-col border-l @min-[720px]:w-60 @min-[900px]:w-72"
      >
        <div className="p-3">
          <InputGroup className="h-8 border-transparent bg-muted/60 shadow-none">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Find a node"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && results[0]) {
                  event.preventDefault()
                  select(results[0].id)
                }
                if (event.key === "Escape") setQuery("")
              }}
              placeholder="Find a node"
              value={query}
            />
            {query && (
              <InputGroupAddon align="inline-end">
                <Button
                  aria-label="Clear the search"
                  onClick={() => setQuery("")}
                  size="icon-xs"
                  variant="ghost"
                >
                  <X />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>

        {search ? (
          <div className="min-h-0 flex-1 scroll-fade overflow-y-auto px-2 pb-2">
            {results.length ? (
              results.map((node) => (
                <Row
                  detail={nodeKind(node)}
                  index={colors.get(node.community) ?? 0}
                  key={node.id}
                  label={node.label}
                  onClick={() => select(node.id)}
                />
              ))
            ) : (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">
                Nothing matches “{search}”.
              </p>
            )}
          </div>
        ) : active ? (
          <NodeDetails
            colors={colors}
            graph={graph}
            mapId={mapId}
            names={names}
            node={active}
            onBack={() => select()}
            onSelect={select}
            revision={revision}
          />
        ) : (
          <>
            <div className="flex h-8 items-center justify-between gap-2 px-4">
              <h2 className="text-sm text-muted-foreground">Communities</h2>
              {hidden.size > 0 && (
                <Button
                  className="-mr-2 text-muted-foreground hover:text-foreground"
                  onClick={() => setHidden(new Set())}
                  size="xs"
                  variant="ghost"
                >
                  Show all
                </Button>
              )}
            </div>
            <ul
              className="min-h-0 flex-1 scroll-fade overflow-y-auto px-2 pb-2"
              onPointerLeave={() => setHighlight(undefined)}
            >
              {graph.communities.map(({ id, nodes, name }, index) => {
                const isShown = !hidden.has(id)
                return (
                  <li key={id}>
                    <button
                      aria-pressed={isShown}
                      className={cn(
                        "flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60",
                        !isShown && "text-muted-foreground"
                      )}
                      onBlur={() => setHighlight(undefined)}
                      onClick={(event) => toggle(id, event.altKey)}
                      onFocus={() => isShown && setHighlight(id)}
                      onPointerEnter={() =>
                        setHighlight(isShown ? id : undefined)
                      }
                      title={`${name}\nClick to ${isShown ? "hide" : "show"} it, ⌥-click to show only this one.`}
                      type="button"
                    >
                      <Dot index={index} isHollow={!isShown} />
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {nodes.length.toLocaleString()}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}

        <p
          className="flex h-10 shrink-0 items-center gap-1.5 border-t px-4 text-xs text-muted-foreground"
          title={
            shown.limited
              ? "The overview shows the best-connected nodes. Search, or hide communities, to see the rest."
              : undefined
          }
        >
          <span className="font-mono text-foreground tabular-nums">
            {shown.nodes.length.toLocaleString()}
          </span>
          {shown.nodes.length < graph.byId.size && (
            <>
              of
              <span className="font-mono tabular-nums">
                {graph.byId.size.toLocaleString()}
              </span>
            </>
          )}
          nodes
          <span aria-hidden="true">·</span>
          <span className="font-mono text-foreground tabular-nums">
            {shown.links.length.toLocaleString()}
          </span>
          links
        </p>
      </aside>
    </div>
  )
}

/** A community's color. Hollow when the community is hidden. */
function Dot({ index, isHollow }: { index: number; isHollow?: boolean }) {
  const color = `var(${communityColor(index)})`
  const style: CSSProperties = isHollow
    ? { boxShadow: `inset 0 0 0 1.5px ${color}` }
    : { backgroundColor: color }
  return (
    <span
      aria-hidden="true"
      className="size-2.5 shrink-0 rounded-full"
      style={style}
    />
  )
}

function Row({
  index,
  label,
  detail,
  onClick,
  title,
}: {
  index: number
  label: string
  detail?: string
  onClick: () => void
  title?: string
}) {
  return (
    <button
      className="flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 py-1 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
      onClick={onClick}
      title={title}
      type="button"
    >
      <Dot index={index} />
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      {detail && (
        <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
          {detail}
        </span>
      )}
    </button>
  )
}

const kindIcons = {
  feature: Sparkles,
  fix: Bug,
  change: Pencil,
  refactor: Wrench,
  docs: FileText,
  chore: Wrench,
  decision: FileText,
} satisfies Record<GraphNode["kind"], typeof FileText>

function KindIcon({ kind }: { kind: GraphNode["kind"] }) {
  const Icon = kindIcons[kind]
  return <Icon aria-hidden="true" className="size-3.5" />
}

function NodeDetails({
  graph,
  node,
  mapId,
  revision,
  colors,
  names,
  onBack,
  onSelect,
}: {
  graph: GraphData
  node: GraphNode
  mapId: string
  revision?: number
  colors: ReadonlyMap<number, number>
  names: ReadonlyMap<number, string>
  onBack: () => void
  onSelect: (id: string) => void
}) {
  const note = useQuery({
    queryKey: ["context-note", mapId, node.id, revision],
    queryFn: () =>
      callDesktop("context_note", { id: mapId, nodeId: node.id }, z.string()),
    retry: false,
    meta: { errorTitle: "Couldn’t open this note" },
  })
  const edges = graph.connected.get(node.id) ?? []
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 items-center px-2">
        <Button
          className="text-muted-foreground hover:text-foreground"
          onClick={onBack}
          size="xs"
          variant="ghost"
        >
          <ArrowLeft /> Communities
        </Button>
      </div>
      <div className="min-h-0 flex-1 scroll-fade overflow-y-auto px-4 pt-2 pb-4">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <KindIcon kind={node.kind} />
          {nodeKind(node)}
          <span aria-hidden="true">·</span>
          <Dot index={colors.get(node.community) ?? 0} />
          <span className="truncate">{names.get(node.community)}</span>
        </p>
        <h2 className="mt-2 text-lg leading-snug font-medium wrap-break-word">
          {node.label}
        </h2>
        <div className="mt-4">
          {note.data ? (
            <Markdown
              isStreaming={false}
              look="document"
              text={note.data.replace(/^# [^\n]*\n+/, "")}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {note.isError ? "This note isn’t available." : "Opening note…"}
            </p>
          )}
        </div>

        <div className="mt-6 flex items-center justify-between gap-2">
          <h3 className="text-sm text-muted-foreground">Connections</h3>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {edges.length}
          </span>
        </div>
        <div className="-mx-2 mt-1">
          {edges.slice(0, 60).map((edge) => {
            const neighbor = graph.byId.get(
              edge.source === node.id ? edge.target : edge.source
            )
            if (!neighbor) return null
            return (
              <Row
                detail={edge.relation?.replaceAll("_", " ")}
                index={colors.get(neighbor.community) ?? 0}
                key={JSON.stringify([edge.source, edge.target, edge.relation])}
                label={neighbor.label}
                onClick={() => onSelect(neighbor.id)}
                title={[
                  neighbor.label,
                  edge.relation?.replaceAll("_", " "),
                  edge.confidence?.toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            )
          })}
          {edges.length > 60 && (
            <p className="px-2 pt-1 text-xs text-muted-foreground">
              And {edges.length - 60} more.
            </p>
          )}
          {!edges.length && (
            <p className="px-2 pt-1 text-sm text-muted-foreground">
              Nothing links here yet.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
