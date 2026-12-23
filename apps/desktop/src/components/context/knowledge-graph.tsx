import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { useQuery } from "@tanstack/react-query"
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  GitPullRequest,
  Search,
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
  const [selected, setSelected] = useState<string>()
  const [query, setQuery] = useState("")
  const search = useDeferredValue(query.trim())
  const results = useMemo(() => findNodes(graph, search), [graph, search])
  const colors = useMemo(
    () => new Map(graph.communities.map(({ id }, index) => [id, index])),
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
  const enabled = graph.communities.filter(({ id }) => !hidden.has(id)).length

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
    setQuery("")
  }

  function toggle(id: number, checked: boolean) {
    setHidden((previous) => {
      const next = new Set(previous)
      if (checked) next.delete(id)
      else next.add(id)
      return next
    })
    if (!checked && active?.community === id) setSelected(undefined)
  }

  return (
    <div className="knowledge-graph relative flex min-h-0 flex-1 overflow-hidden rounded-xl border bg-background shadow-xs">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="pointer-events-none absolute top-4 left-4 z-10 max-w-[calc(100%-2rem)] rounded-md border bg-card/90 px-2.5 py-1.5 text-xs text-muted-foreground shadow-xs">
          <span className="font-mono text-foreground">
            {shown.nodes.length.toLocaleString()}
          </span>{" "}
          nodes
          <span className="mx-2 text-border" aria-hidden="true">
            |
          </span>
          <span className="font-mono text-foreground">
            {shown.links.length.toLocaleString()}
          </span>{" "}
          links
          {shown.limited && <span className="ml-2">· Overview</span>}
        </div>
        <GraphCanvas
          colors={colors}
          links={shown.links}
          nodes={shown.nodes}
          onSelect={select}
          selected={selected}
        />
        {shown.limited && (
          <div className="pointer-events-none absolute right-4 bottom-4 hidden max-w-44 rounded-md border bg-card/90 px-2.5 py-1.5 text-xs text-muted-foreground @min-[680px]:block">
            Search or narrow the communities to see more nodes.
          </div>
        )}
      </div>
      <aside
        aria-label="Explore graph"
        className="flex w-48 shrink-0 flex-col border-l bg-card @min-[740px]:w-65"
      >
        <div className="border-b p-3">
          <InputGroup className="bg-background">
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
              placeholder="Find a node…"
              value={query}
            />
            {query && (
              <InputGroupAddon align="inline-end">
                <Button
                  aria-label="Clear node search"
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
          <div className="min-h-0 flex-1 scroll-fade overflow-y-auto p-2">
            {results.length ? (
              results.map((node) => (
                <button
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted"
                  key={node.id}
                  onClick={() => select(node.id)}
                  type="button"
                >
                  <ColorDot index={colors.get(node.community) ?? 0} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{node.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {node.path?.split(/[/\\]/).at(-1) ?? nodeKind(node)}
                    </span>
                  </span>
                  <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" />
                </button>
              ))
            ) : (
              <p className="p-2 text-sm text-muted-foreground">
                No matching nodes.
              </p>
            )}
          </div>
        ) : active ? (
          <NodeDetails
            graph={graph}
            mapId={mapId}
            node={active}
            onBack={() => select()}
            onSelect={select}
            revision={revision}
          />
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
              <h2 className="text-sm font-medium">Communities</h2>
              <span className="font-mono text-xs text-muted-foreground">
                {enabled}/{graph.communities.length}
              </span>
            </div>
            <label
              className="mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted"
              htmlFor="graph-community-all"
            >
              <Checkbox
                id="graph-community-all"
                checked={
                  enabled > 0 && enabled < graph.communities.length
                    ? "indeterminate"
                    : enabled === graph.communities.length
                }
                onCheckedChange={(checked) =>
                  setHidden(
                    checked === true
                      ? new Set()
                      : new Set(graph.communities.map(({ id }) => id))
                  )
                }
              />
              Show all
            </label>
            <div className="min-h-0 flex-1 scroll-fade overflow-y-auto px-2 pb-2">
              {graph.communities.map(({ id, nodes, name }, index) => (
                <label
                  className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-muted"
                  key={id}
                  htmlFor={`graph-community-${id}`}
                  title={name}
                >
                  <Checkbox
                    id={`graph-community-${id}`}
                    checked={!hidden.has(id)}
                    onCheckedChange={(checked) => toggle(id, checked === true)}
                  />
                  <ColorDot index={index} />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {nodes.length.toLocaleString()}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

function ColorDot({ index }: { index: number }) {
  const style: CSSProperties = {
    backgroundColor: `var(${communityColor(index)})`,
  }
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full"
      style={style}
    />
  )
}

function NodeDetails({
  graph,
  node,
  mapId,
  revision,
  onBack,
  onSelect,
}: {
  graph: GraphData
  node: GraphNode
  mapId: string
  revision?: number
  onBack: () => void
  onSelect: (id: string) => void
}) {
  const isNote = node.path === `notes/${node.id}.md`
  const note = useQuery({
    queryKey: ["context-note", mapId, node.id, revision],
    queryFn: () =>
      callDesktop("context_note", { id: mapId, nodeId: node.id }, z.string()),
    enabled: isNote,
    retry: false,
  })
  const edges = graph.connected.get(node.id) ?? []
  const source = node.path?.split(/[/\\]/).at(-1)
  return (
    <>
      <div className="px-2 pt-2">
        <Button
          className="text-muted-foreground"
          onClick={onBack}
          size="sm"
          variant="ghost"
        >
          <ArrowLeft /> Communities
        </Button>
      </div>
      <div className="min-h-0 flex-1 scroll-fade overflow-y-auto px-3 pt-2 pb-4">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {node.kind === "pull_request" ? (
            <GitPullRequest className="size-3.5" />
          ) : (
            <FileText className="size-3.5" />
          )}
          {nodeKind(node)}
        </p>
        <h2 className="mt-1.5 text-base font-medium wrap-break-word">
          {node.label}
        </h2>
        {source && !isNote && (
          <p
            className="mt-1 font-mono text-xs break-all text-muted-foreground"
            title={node.path}
          >
            {source}
            {node.location ? ` · ${node.location}` : ""}
          </p>
        )}
        {isNote && (
          <div className="mt-3 border-t pt-3">
            {note.data ? (
              <Markdown
                isStreaming={false}
                look="document"
                text={note.data.replace(/^# [^\n]*\n+/, "")}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                {note.isError ? "Could not open note." : "Loading note…"}
              </p>
            )}
          </div>
        )}
        <div className="mt-4 flex items-center justify-between gap-2 border-t pt-3">
          <h3 className="text-xs font-medium">Connections</h3>
          <span className="font-mono text-xs text-muted-foreground">
            {edges.length}
          </span>
        </div>
        <div className="mt-1">
          {edges.slice(0, 60).map((edge) => {
            const neighbor = graph.byId.get(
              edge.source === node.id ? edge.target : edge.source
            )
            if (!neighbor) return null
            return (
              <button
                className="flex w-full items-center gap-1.5 rounded-md px-1 py-1.5 text-left hover:bg-muted focus-visible:bg-muted"
                key={JSON.stringify([edge.source, edge.target, edge.relation])}
                onClick={() => onSelect(neighbor.id)}
                title={[
                  edge.relation?.replaceAll("_", " "),
                  edge.confidence?.toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                type="button"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs">
                    {neighbor.label}
                  </span>
                  {edge.relation && (
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {edge.relation.replaceAll("_", " ")}
                    </span>
                  )}
                </span>
                <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" />
              </button>
            )
          })}
          {edges.length > 60 && (
            <p className="mt-1 text-xs text-muted-foreground">
              Showing 60 of {edges.length} connections.
            </p>
          )}
          {!edges.length && (
            <p className="mt-1 text-xs text-muted-foreground">
              No connections.
            </p>
          )}
        </div>
      </div>
    </>
  )
}
