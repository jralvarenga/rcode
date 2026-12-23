import { Button } from "@repo/ui/components/button"
import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { FolderOpen, RefreshCw } from "lucide-react"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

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
      error: z.string().optional(),
    })
  ),
})

function DocsPage() {
  const desktop = isTauri()
  const index = useQuery({
    queryKey: ["context-maps"],
    queryFn: () => callDesktop("context_index", {}, contextIndex),
    enabled: desktop,
    refetchInterval: 2000,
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

  return (
    <main className="min-h-0 flex-1 scroll-fade overflow-y-auto px-6 py-8">
      <div className="mx-auto flex max-w-4xl flex-col gap-6">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-medium">Context maps</h1>
          <Button
            disabled={!desktop || busy}
            onClick={() => refresh.mutate()}
            size="sm"
            variant="outline"
          >
            <RefreshCw />
            {busy ? "Refreshing…" : "Refresh maps"}
          </Button>
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {!desktop && (
          <p className="text-muted-foreground">
            Context maps are available in the desktop app.
          </p>
        )}
        {desktop && index.data?.maps.length === 0 && !busy && !error && (
          <p className="text-muted-foreground">
            Add a project or send a request to build your first context map.
          </p>
        )}
        {index.data?.maps.map((map) => (
          <section
            className="flex flex-col gap-2 rounded-lg border p-4"
            key={map.id}
          >
            <div className="flex items-center justify-between gap-4">
              <h2 className="min-w-0 truncate font-medium">{map.name}</h2>
              <Button
                disabled={!!map.error}
                onClick={() => reveal.mutate(map.id)}
                size="sm"
                variant="ghost"
              >
                <FolderOpen />
                Show files
              </Button>
            </div>
            {map.folders.map((folder) => (
              <p
                className="font-mono text-xs break-all text-muted-foreground"
                key={folder}
              >
                {folder}
              </p>
            ))}
            <p
              className={
                map.error
                  ? "text-sm text-destructive"
                  : "text-sm text-muted-foreground"
              }
            >
              {map.error ??
                `${map.requests} requests · ${map.work} work summaries · ${map.pullRequests} pull requests · ${map.nodes} graph nodes`}
            </p>
          </section>
        ))}
      </div>
    </main>
  )
}

export const Route = createFileRoute("/docs")({
  component: DocsPage,
})
