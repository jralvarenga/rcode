import type { CodeViewDiffItem, FileDiffMetadata } from "@pierre/diffs"
import { parsePatchFiles } from "@pierre/diffs"
import { CodeView, type CodeViewHandle } from "@pierre/diffs/react"
import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { Skeleton } from "@repo/ui/components/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { cn } from "@repo/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import {
  Columns2,
  FoldVertical,
  Rows2,
  Search,
  UnfoldVertical,
  WrapText,
} from "lucide-react"
import { useCallback, useDeferredValue, useMemo, useRef, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { FileTree } from "@/components/pull-requests/file-tree"
import { ReviewThreadCard } from "@/components/pull-requests/review-thread"
import { useThemeColors } from "@/hooks/appearance/use-theme-colors"
import { useAccountOf } from "@/hooks/pull-requests/use-pull-request-inbox"
import { useResolvedTheme } from "@/hooks/use-resolved-theme"
import { diffThemeCSS } from "@/lib/appearance/diffs"
import { buildFileTree, flattenFileTree } from "@/lib/pull-requests/file-tree"
import { pullRequestDiffOptions } from "@/lib/pull-requests/queries"
import { threadsByFile } from "@/lib/pull-requests/readiness"
import type {
  ChangedFile,
  PullRequestDetail,
  PullRequestPreview,
  ReviewThread,
} from "@/models/pull-request"

type DiffStyle = "split" | "unified"

const STYLE_KEY = "rcode.pullRequests.diffStyle"
const WRAP_KEY = "rcode.pullRequests.wrap"

// A file's header sticks to the top, where the scroller fades. Its first 12px
// stay empty, as deep as the fade (`scroll-fade-t-3`), so its text never fades.
// The virtualizer has to know the height too.
const HEADER_HEIGHT = 56
const HEADER_CSS = `[data-diffs-header=default] {
  box-sizing: border-box;
  height: ${HEADER_HEIGHT}px;
  padding-top: 12px;
}`

function readStored<T extends string>(
  key: string,
  allowed: T[],
  fallback: T
): T {
  try {
    const value = localStorage.getItem(key)
    return allowed.find((option) => option === value) ?? fallback
  } catch {
    return fallback
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Only a convenience.
  }
}

interface Props {
  pr: PullRequestPreview
  /** Its files and comments, once they're read. The diff doesn't wait. */
  detail: PullRequestDetail | undefined
}

const none: never[] = []

/**
 * Every changed file, in one virtualized diff from Pierre's `@pierre/diffs`,
 * beside a tree of them. Comments on lines sit under their line.
 */
export function PullRequestFiles({ pr, detail }: Props) {
  const account = useAccountOf(pr.url).account?.key
  const listedFiles = detail?.files ?? none
  const reviewThreads = detail?.threads ?? none
  const diff = useQuery({
    ...pullRequestDiffOptions(pr.url, pr.headSha, account),
    enabled: Boolean(account),
    meta: { errorTitle: "Couldn’t read the diff" },
  })
  const theme = useResolvedTheme()
  const colors = useThemeColors()
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the colors change
  const unsafeCSS = useMemo(() => diffThemeCSS(), [colors])
  const viewer = useRef<CodeViewHandle<ReviewThread, undefined>>(null)
  const [diffStyle, setDiffStyle] = useState<DiffStyle>(() =>
    readStored(STYLE_KEY, ["split", "unified"], "unified")
  )
  const [wrap, setWrap] = useState(
    () => readStored(WRAP_KEY, ["on", "off"], "off") === "on"
  )
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [activePath, setActivePath] = useState<string>()
  const [filter, setFilter] = useState("")
  const query = useDeferredValue(filter.trim().toLowerCase())
  // While a click scrolls the diff, the tree keeps the file clicked.
  const scrollingTo = useRef<{ path: string; until: number }>(undefined)

  const parsed = useMemo(() => {
    if (!diff.data) return new Map<string, FileDiffMetadata>()
    const files = parsePatchFiles(diff.data).flatMap(({ files }) => files)
    return new Map(files.map((file) => [file.name, file]))
  }, [diff.data])

  // The tree comes from the host's list, so it shows before the diff arrives.
  // Files past the first 100 only the diff knows are added from it.
  const files = useMemo<ChangedFile[]>(() => {
    const listed = new Set(listedFiles.map(({ path }) => path))
    const extra = [...parsed.values()]
      .filter(({ name }) => !listed.has(name))
      .map((file) => ({
        path: file.name,
        additions: file.hunks.reduce(
          (sum, hunk) => sum + hunk.additionLines,
          0
        ),
        deletions: file.hunks.reduce(
          (sum, hunk) => sum + hunk.deletionLines,
          0
        ),
        change:
          file.type === "new"
            ? "added"
            : file.type === "deleted"
              ? "deleted"
              : "modified",
      }))
    return diff.data === undefined
      ? listedFiles
      : [...listedFiles.filter(({ path }) => parsed.has(path)), ...extra]
  }, [listedFiles, parsed, diff.data])

  const shown = useMemo(
    () =>
      query
        ? files.filter(({ path }) => path.toLowerCase().includes(query))
        : files,
    [files, query]
  )
  const tree = useMemo(() => buildFileTree(shown), [shown])
  const order = useMemo(() => flattenFileTree(tree), [tree])
  const threads = useMemo(() => threadsByFile(reviewThreads), [reviewThreads])
  const comments = useMemo(
    () =>
      new Map(
        [...threads].map(([path, list]) => [
          path,
          list.reduce(
            (sum, thread) =>
              sum + (thread.commentCount ?? thread.comments.length),
            0
          ),
        ])
      ),
    [threads]
  )

  const items = useMemo<CodeViewDiffItem<ReviewThread>[]>(
    () =>
      order.flatMap((path) => {
        const fileDiff = parsed.get(path)
        if (!fileDiff) return []
        return [
          {
            id: path,
            type: "diff" as const,
            fileDiff,
            collapsed: collapsed.has(path),
            annotations: (threads.get(path) ?? []).map((thread) => ({
              side: thread.side,
              lineNumber: thread.line ?? 0,
              metadata: thread,
            })),
          },
        ]
      }),
    [order, parsed, threads, collapsed]
  )

  const select = useCallback((path: string) => {
    setActivePath(path)
    scrollingTo.current = { path, until: Date.now() + 900 }
    viewer.current?.scrollTo({
      type: "item",
      id: path,
      align: "start",
      behavior: "smooth",
    })
  }, [])

  const frame = useRef(0)
  const onScroll = useCallback(
    (
      scrollTop: number,
      instance: { getTopForItem(id: string): number | undefined }
    ) => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        const pending = scrollingTo.current
        if (pending && Date.now() < pending.until) return
        let current = order[0]
        for (const path of order) {
          const top = instance.getTopForItem(path)
          if (top === undefined || top > scrollTop + 48) break
          current = path
        }
        setActivePath(current)
      })
    },
    [order]
  )

  const allCollapsed = items.length > 0 && collapsed.size >= items.length

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border/60 @[720px]:flex">
        <div className="relative px-3 pt-3 pb-2">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-[calc(50%-2px)] text-muted-foreground"
          />
          <Input
            aria-label="Filter files"
            className="h-7 pl-7 text-sm"
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setFilter("")
            }}
            placeholder="Filter files"
            value={filter}
          />
        </div>
        <div className="no-scrollbar min-h-0 flex-1 scroll-fade overflow-y-auto px-1.5 pb-3">
          {tree.length ? (
            <FileTree
              activePath={activePath}
              closed={closed}
              comments={comments}
              nodes={tree}
              onSelect={select}
              onToggle={(path) =>
                setClosed((current) => {
                  const next = new Set(current)
                  if (!next.delete(path)) next.add(path)
                  return next
                })
              }
            />
          ) : !detail && diff.isPending ? (
            <div
              aria-label="Reading the files"
              className="flex flex-col gap-3 px-2 py-2"
              role="status"
            >
              {[60, 75, 50, 80, 65].map((width) => (
                <Skeleton
                  className="h-4"
                  key={width}
                  style={{ width: `${width}%` }}
                />
              ))}
            </div>
          ) : (
            <p className="px-2 py-2 text-sm text-muted-foreground">
              No file matches that.
            </p>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center gap-3 border-b border-border/60 px-4">
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            <span className="text-foreground">
              {files.length || (pr.changedFiles ?? 0)}
            </span>{" "}
            {(files.length || pr.changedFiles) === 1 ? "file" : "files"}
            {diff.data !== undefined &&
            pr.changedFiles !== null &&
            files.length < pr.changedFiles
              ? ` shown of ${pr.changedFiles}`
              : null}
            {pr.additions !== null && pr.deletions !== null ? (
              <span className="ml-2 font-mono text-xs tabular-nums">
                <span className="text-success">+{pr.additions}</span>{" "}
                <span className="text-destructive">−{pr.deletions}</span>
              </span>
            ) : null}
          </p>
          <Button
            aria-label={allCollapsed ? "Open every file" : "Fold every file"}
            onClick={() =>
              setCollapsed(allCollapsed ? new Set() : new Set(order))
            }
            size="icon-sm"
            title={allCollapsed ? "Open every file" : "Fold every file"}
            variant="ghost"
          >
            {allCollapsed ? (
              <UnfoldVertical className="size-4 text-muted-foreground" />
            ) : (
              <FoldVertical className="size-4 text-muted-foreground" />
            )}
          </Button>
          <ToggleGroup
            aria-label="Wrap long lines"
            onValueChange={(value) => {
              const next = value.includes("wrap")
              setWrap(next)
              store(WRAP_KEY, next ? "on" : "off")
            }}
            size="sm"
            value={wrap ? ["wrap"] : []}
          >
            <ToggleGroupItem
              aria-label="Wrap long lines"
              className="text-muted-foreground aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
              title="Wrap long lines"
              value="wrap"
            >
              <WrapText className="size-4" />
            </ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup
            aria-label="Diff layout"
            className="rounded-lg bg-muted/60 p-0.5"
            deselectable={false}
            onValueChange={([value]) => {
              if (value !== "split" && value !== "unified") return
              setDiffStyle(value)
              store(STYLE_KEY, value)
            }}
            size="sm"
            spacing={1}
            value={[diffStyle]}
          >
            <ToggleGroupItem
              className="h-7 font-normal text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
              value="unified"
            >
              <Rows2 aria-hidden="true" className="size-3.5" />
              Unified
            </ToggleGroupItem>
            <ToggleGroupItem
              className="h-7 font-normal text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
              value="split"
            >
              <Columns2 aria-hidden="true" className="size-3.5" />
              Split
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="relative min-h-0 flex-1">
          {diff.error ? (
            <LoadFailed
              className="p-6"
              refetch={diff.refetch}
              title="Couldn’t read the diff"
            >
              The diff isn’t available right now.
            </LoadFailed>
          ) : diff.isPending ? (
            <DiffSkeleton />
          ) : (
            <div
              className="absolute inset-0 animate-appear motion-reduce:animate-none"
              style={
                {
                  "--diffs-font-family": "var(--font-mono)",
                  "--diffs-header-font-family": "var(--font-sans)",
                  "--diffs-font-size": "12.5px",
                  "--diffs-line-height": "20px",
                } as React.CSSProperties
              }
            >
              <CodeView<ReviewThread, undefined>
                className="h-full scroll-fade overflow-y-auto overscroll-contain scroll-fade-t-3"
                items={items}
                onScroll={onScroll}
                options={{
                  theme: { light: "pierre-light", dark: "pierre-dark" },
                  themeType: theme,
                  diffStyle,
                  overflow: wrap ? "wrap" : "scroll",
                  diffIndicators: "bars",
                  lineDiffType: "word-alt",
                  hunkSeparators: "line-info",
                  stickyHeaders: true,
                  itemMetrics: { diffHeaderHeight: HEADER_HEIGHT },
                  unsafeCSS: HEADER_CSS + (unsafeCSS ?? ""),
                  layout: { paddingTop: 0, paddingBottom: 64, gap: 4 },
                }}
                ref={viewer}
                renderAnnotation={(...[annotation]) =>
                  annotation.metadata ? (
                    <ReviewThreadCard
                      thread={annotation.metadata}
                      url={pr.url}
                    />
                  ) : null
                }
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function DiffSkeleton() {
  return (
    <div
      aria-label="Reading the diff"
      className="flex flex-col gap-3 p-4"
      role="status"
    >
      {[0, 1].map((file) => (
        <div
          className="flex flex-col gap-2 overflow-hidden rounded-xl border border-border p-3"
          key={file}
        >
          <Skeleton className="h-4 w-1/3" />
          {[70, 85, 60, 92, 40, 75].map((width, line) => (
            <Skeleton
              className={cn(
                "h-3",
                line === 2 && "bg-success/15",
                line === 4 && "bg-destructive/15"
              )}
              key={width}
              style={{ width: `${width}%` }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
