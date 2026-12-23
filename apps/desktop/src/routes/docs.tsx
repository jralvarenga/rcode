import { Button } from "@repo/ui/components/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { FolderOpen, FolderTree, Network, RefreshCw } from "lucide-react"
import { z } from "zod"

import { KnowledgeGraph } from "@/components/context/knowledge-graph"
import { contextGraphSchema, knowledgeGraph } from "@/lib/context/graph"
import { callDesktop } from "@/lib/desktop"
import { useProjectStore } from "@/lib/projects/store"

const contextIndex = z.object({
  running: z.boolean(),
  error: z.string().nullable(),
  maps: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      folders: z.array(z.string()),
      requests: z.number().optional(),
      work: z.number().optional(),
      pullRequests: z.number().optional(),
      nodes: z.number().optional(),
      graphRevision: z.number().optional(),
      knowledgeErrors: z.array(z.string()).optional(),
      error: z.string().optional(),
    })
  ),
})

function DocsPage() {
  const desktop = isTauri()
  const { map: requested, project: projectId } = Route.useSearch()
  const projectFolder = useProjectStore(
    (state) => state.projects.find(({ id }) => id === projectId)?.folders[0]
  )
  const navigate = Route.useNavigate()
  const index = useQuery({
    queryKey: ["context-maps"],
    queryFn: () => callDesktop("context_index", {}, contextIndex),
    enabled: desktop,
    refetchInterval: 2000,
  })
  const maps = index.data?.maps ?? []
  const map = projectId
    ? maps.find(({ folders }) => folders.includes(projectFolder ?? projectId))
    : (maps.find(({ id }) => id === requested) ?? maps[0])
  const graph = useQuery({
    queryKey: ["context-graph", map?.id, map?.graphRevision],
    queryFn: () =>
      callDesktop("context_graph", { id: map?.id }, contextGraphSchema),
    select: knowledgeGraph,
    enabled: desktop && !!map && !map.error,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === map?.id ? previous : undefined,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
  })
  const refresh = useMutation({
    mutationFn: () => callDesktop("refresh_context", {}, z.null()),
    onSuccess: () => index.refetch(),
  })
  const reveal = useMutation({
    mutationFn: (id: string) => callDesktop("reveal_context", { id }, z.null()),
  })
  const error =
    refresh.error?.message ??
    reveal.error?.message ??
    index.error?.message ??
    index.data?.error
  const busy = index.data?.running || refresh.isPending
  const empty = !desktop
    ? "Knowledge graphs are available in the desktop app."
    : (map?.error ??
      graph.error?.message ??
      (!index.data || (busy && !map)
        ? "Loading context maps…"
        : map
          ? graph.isPending
            ? "Loading graph…"
            : "This project has no graph nodes yet."
          : projectId
            ? "This project’s map is not available yet."
            : "Add a project or send a request to build a knowledge graph."))

  return (
    <main className="@container flex min-h-0 flex-1 flex-col gap-4 px-4 pt-4 pb-4 @min-[680px]:px-6 @min-[680px]:pt-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-nav-docs/20 bg-nav-docs/10 text-nav-docs">
            <Network className="size-4.5" />
          </div>
          <h1 className="text-xl font-medium tracking-tight">
            Knowledge graph
          </h1>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            aria-label="Show context files"
            disabled={!map || !!map.error}
            onClick={() => map && reveal.mutate(map.id)}
            size="sm"
            title="Show context files"
            variant="ghost"
          >
            <FolderOpen />
            <span className="hidden @min-[600px]:inline">Show files</span>
          </Button>
          <Button
            aria-label="Refresh maps"
            disabled={!desktop || busy}
            onClick={() => refresh.mutate()}
            size="sm"
            title="Refresh maps"
            variant="outline"
          >
            <RefreshCw
              className={
                busy ? "animate-spin motion-reduce:animate-none" : undefined
              }
            />
            <span className="hidden @min-[600px]:inline">
              {busy ? "Refreshing…" : "Refresh"}
            </span>
          </Button>
        </div>
      </header>
      {!!maps.length && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Select
            value={map?.id ?? null}
            onValueChange={(id) => {
              if (id)
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    project: undefined,
                    map: id,
                  }),
                })
            }}
          >
            <SelectTrigger
              aria-label="Project or folder"
              className="w-56 max-w-full"
              size="sm"
            >
              <FolderTree className="text-muted-foreground" />
              <SelectValue placeholder="Choose a project">
                {map?.name}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {maps.map(({ id, name, folders }) => (
                  <SelectItem key={id} value={id} title={folders.join("\n")}>
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {map && !map.error && (
            <p className="text-xs text-muted-foreground">
              {map.requests ?? 0} requests <span aria-hidden="true">·</span>{" "}
              {map.work ?? 0} work summaries <span aria-hidden="true">·</span>{" "}
              {map.pullRequests ?? 0} pull requests
            </p>
          )}
        </div>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {map?.knowledgeErrors?.map((message) => (
        <p className="text-sm text-warning" key={message} role="status">
          {message}
        </p>
      ))}
      {map && !map.error && graph.data?.byId.size ? (
        <KnowledgeGraph
          graph={graph.data}
          key={map.id}
          mapId={map.id}
          revision={map.graphRevision}
        />
      ) : (
        <div
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border bg-card p-6 text-center"
          role="status"
        >
          <Network
            aria-hidden="true"
            className="size-6 text-muted-foreground"
          />
          <p className="text-sm text-muted-foreground">{empty}</p>
        </div>
      )}
    </main>
  )
}

export const Route = createFileRoute("/docs")({
  validateSearch: z.object({
    map: z.string().optional().catch(undefined),
    project: z.string().optional().catch(undefined),
  }),
  component: DocsPage,
})
