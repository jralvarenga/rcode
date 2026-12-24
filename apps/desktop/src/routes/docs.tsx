import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { cn } from "@repo/ui/lib/utils"
import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { ChevronsUpDown, FolderOpen, Network, RotateCw } from "lucide-react"
import { z } from "zod"

import { KnowledgeGraph } from "@/components/context/knowledge-graph"
import { SummaryControls } from "@/components/context/summary-controls"
import { contextGraphSchema, knowledgeGraph } from "@/lib/context/graph"
import { summaryRefSchema } from "@/lib/context/summarize"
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
      features: z.number().optional(),
      changes: z.number().optional(),
      pendingSummaries: z.array(summaryRefSchema).optional(),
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
  const isLoading =
    desktop &&
    !map?.error &&
    !graph.error &&
    (!index.data || (busy && !map) || (map && graph.isPending))
  const emptyTitle = isLoading
    ? "Building the map…"
    : map?.error || graph.error
      ? "Couldn’t open this map"
      : "No knowledge yet"
  const empty = !desktop
    ? "Knowledge graphs are available in the desktop app."
    : isLoading
      ? "Each feature joins its changes and pull requests."
      : (map?.error ??
        graph.error?.message ??
        (map
          ? "This project has nothing in its map yet."
          : projectId
            ? "This project’s map isn’t ready yet."
            : "Add a project or send a request, and its map shows here."))

  const counts =
    map &&
    !map.error &&
    ([
      [map.features ?? 0, "features"],
      [map.changes ?? 0, "changes"],
      [map.pullRequests ?? 0, "pull requests"],
    ] as const)

  return (
    <main className="@container flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-1 px-5">
        <h1 className="shrink-0 text-lg font-medium">Knowledge</h1>
        {!!maps.length && (
          <>
            <span
              aria-hidden="true"
              className="px-1 text-lg text-muted-foreground/60"
            >
              /
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={`Project: ${map?.name ?? "none"}`}
                    className="min-w-0 shrink px-2 text-lg font-normal"
                    variant="ghost"
                  />
                }
              >
                <span className="truncate">{map?.name ?? "Choose one"}</span>
                <ChevronsUpDown
                  aria-hidden="true"
                  className="text-muted-foreground"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-w-80 min-w-56">
                <DropdownMenuRadioGroup
                  onValueChange={(id: string) =>
                    void navigate({
                      search: (previous) => ({
                        ...previous,
                        project: undefined,
                        map: id,
                      }),
                    })
                  }
                  value={map?.id ?? ""}
                >
                  {maps.map(({ id, name, folders }) => (
                    <DropdownMenuRadioItem
                      key={id}
                      title={folders.join("\n")}
                      value={id}
                    >
                      <span className="truncate">{name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        <div className="flex-1" />
        {counts && (
          <p className="mr-2 hidden items-center gap-1.5 text-sm text-muted-foreground @min-[900px]:flex">
            {counts.map(([count, label], index) => (
              <span className="flex items-center gap-1.5" key={label}>
                {index > 0 && <span aria-hidden="true">·</span>}
                <span className="font-mono text-foreground tabular-nums">
                  {count.toLocaleString()}
                </span>
                {label}
              </span>
            ))}
          </p>
        )}
        <Button
          aria-label="Show the files"
          className="text-muted-foreground hover:text-foreground"
          disabled={!map || !!map.error}
          onClick={() => map && reveal.mutate(map.id)}
          size="icon-sm"
          title="Show the files"
          variant="ghost"
        >
          <FolderOpen />
        </Button>
        <Button
          aria-label="Build the maps again"
          className="-mr-1 text-muted-foreground hover:text-foreground"
          disabled={!desktop || busy}
          onClick={() => refresh.mutate()}
          size="icon-sm"
          title={busy ? "Building…" : "Build again"}
          variant="ghost"
        >
          <RotateCw
            className={cn(busy && "animate-spin motion-reduce:animate-none")}
          />
        </Button>
      </header>
      {map && <SummaryControls mapId={map.id} pending={map.pendingSummaries} />}
      {(error || !!map?.knowledgeErrors?.length) && (
        <div className="flex flex-col gap-1 px-5 pb-3">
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
        </div>
      )}
      {map && !map.error && graph.data?.byId.size ? (
        <KnowledgeGraph
          graph={graph.data}
          key={map.id}
          mapId={map.id}
          revision={map.graphRevision}
        />
      ) : (
        <Empty className="flex-1 border-t" role="status">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Network />
            </EmptyMedia>
            <EmptyTitle>{emptyTitle}</EmptyTitle>
            <EmptyDescription>{empty}</EmptyDescription>
          </EmptyHeader>
        </Empty>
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
