import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet"
import { useMatch, useParams } from "@tanstack/react-router"
import { ArrowLeft, List, RotateCw, X } from "lucide-react"
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react"
import {
  lazy,
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { AppTopbar } from "@/components/app-topbar"
import { WorkspaceDetails } from "@/components/chat/workspace/workspace-details"
import { useBranches } from "@/hooks/chat/use-branches"
import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import { useWorkspaceChanges } from "@/hooks/chat/use-workspace-changes"
import { changeDraft } from "@/lib/chat/drafts"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"

const Diff = lazy(() => import("@/components/chat/workspace/workspace-diff"))
const loading = (
  <p className="p-4 text-sm text-muted-foreground" role="status">
    Reading changes…
  </p>
)
type View = "details" | "changes"
type Selection = View | "closed"

export function WorkspaceFrame({ children }: { children: ReactNode }) {
  const route = useMatch({ from: "/_chat", shouldThrow: false })
  const { chatId } = useParams({ strict: false })
  const draftId = useChatStore((state) => state.draftId)
  const id = chatId ?? draftId
  const saved = useChatStore(({ chats }) => Boolean(chats[id]))
  const chatFolder = useChatStore(({ chats }) => chats[id]?.folder)
  const chatBranch = useChatStore(({ chats }) => chats[id]?.branch)
  const context = useChatStore(({ chats }) => chats[id]?.context)
  const links = useChatStore(({ chats }) => chats[id]?.pullRequests)
  const hasDraft = useChatStore(({ drafts }) => Boolean(drafts[id]))
  const draftFolder = useChatStore(({ drafts }) => drafts[id]?.folder)
  const preferredFolder = usePreferences((state) => state.folder)
  const folder = saved ? chatFolder : hasDraft ? draftFolder : preferredFolder
  const scope = route && (!chatId || saved || hasDraft) ? id : undefined
  const [selection, setSelection] = useState<{
    scope: string
    view: Selection
  }>()

  const body = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const node = body.current
    if (!node) return
    setWidth(node.clientWidth)
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const dockDetails = width >= 900
  const dockDiff = width >= 1040
  const requested = selection?.scope === scope ? selection?.view : undefined
  const view =
    !scope || requested === "closed"
      ? undefined
      : (requested ?? (dockDetails ? "details" : undefined))
  const changeView = (next: Selection = "closed") => {
    if (scope) setSelection({ scope, view: next })
  }
  const reduceMotion = useReducedMotion()
  const transition = {
    duration: reduceMotion ? 0 : 0.2,
    ease: "easeOut" as const,
  }

  const branches = useBranches(scope ? folder : undefined, !!view)
  const current = branches.branches.data?.current
  const source = {
    folder: scope ? folder : undefined,
    branch: scope ? (saved ? chatBranch : (current ?? undefined)) : undefined,
    pullRequests: scope ? links : undefined,
  }
  const { pullRequests, branchPullRequest } = useChatPullRequests(source)
  const base =
    branchPullRequest?.wanted === current
      ? branchPullRequest?.baseRef
      : undefined
  const changes = useWorkspaceChanges(folder, current, base, !!view)

  const details = (docked: boolean) => (
    <WorkspaceDetails
      chatId={id}
      context={context}
      changes={changes}
      docked={docked}
      folder={folder}
      key={JSON.stringify([scope, folder])}
      onChanges={() => changeView("changes")}
      onClose={() => changeView()}
      onFolderChange={
        saved
          ? undefined
          : (next) => {
              usePreferences.getState().chooseFolder(next)
              if (hasDraft) changeDraft(id, { folder: next })
            }
      }
      pullRequests={pullRequests}
    />
  )
  const diff = () => (
    <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
      {changes.error && (
        <p className="px-4 py-2 text-sm text-destructive" role="alert">
          {changes.error.message}
        </p>
      )}
      {changes.data ? (
        <Suspense fallback={loading}>
          <Diff changes={changes.data} />
        </Suspense>
      ) : changes.data === null ? (
        <p className="p-4 text-sm text-muted-foreground">
          This checkout is outside a Git repository.
        </p>
      ) : changes.isError ? null : (
        loading
      )}
    </div>
  )
  const compare = changes.data ? `vs ${changes.data.base}` : ""
  const refresh = (
    <Button
      aria-label="Refresh changes"
      disabled={changes.isFetching}
      onClick={() => void changes.refetch()}
      size="icon-xs"
      variant="ghost"
    >
      <RotateCw />
    </Button>
  )

  return (
    <LayoutGroup id="chat-workspace">
      <AppTopbar
        workspace={
          scope && (
            <Popover
              open={view === "details" && !dockDetails}
              onOpenChange={(open) => {
                if (!dockDetails && (open || view === "details"))
                  changeView(open ? "details" : undefined)
              }}
            >
              <PopoverTrigger
                aria-label="Workspace details"
                aria-expanded={!!view}
                render={
                  <Button
                    className="text-muted-foreground data-[active=true]:bg-accent data-[active=true]:text-foreground"
                    data-active={Boolean(view)}
                    size="icon-sm"
                    title="Workspace details"
                    variant="ghost"
                    onClick={() => {
                      if (dockDetails || view === "changes")
                        changeView(view ? undefined : "details")
                    }}
                  />
                }
              >
                <motion.span
                  className="inline-flex"
                  animate={{ scale: view ? 0.9 : 1 }}
                  transition={transition}
                >
                  <List className="size-4" />
                </motion.span>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={8}
                className="w-80 gap-0 p-1.5"
              >
                <PopoverTitle className="sr-only">
                  Workspace details
                </PopoverTitle>
                {!dockDetails && (
                  <motion.div
                    layoutId="workspace-details"
                    transition={transition}
                  >
                    {details(false)}
                  </motion.div>
                )}
              </PopoverContent>
            </Popover>
          )
        }
      />
      <div className="relative flex min-h-0 min-w-0 flex-1" ref={body}>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {children}
        </div>
        <AnimatePresence initial={false} mode="popLayout">
          {view === "details" && dockDetails && (
            <motion.aside
              aria-label="Workspace details"
              className="m-2 ml-0 flex max-h-[calc(100%_-_1rem)] w-80 shrink-0 flex-col self-start overflow-hidden rounded-xl border bg-popover shadow-sm"
              initial={{ opacity: 0, width: 0 }}
              animate={{ opacity: 1, width: 320 }}
              exit={{ opacity: 0, width: 0 }}
              key="details"
              transition={transition}
              layoutId="workspace-details"
            >
              <div className="w-[318px] scroll-fade overflow-y-auto p-1.5">
                {details(true)}
              </div>
            </motion.aside>
          )}
          {view === "changes" && dockDiff && (
            <motion.aside
              aria-label="Checkout changes"
              className="flex w-[46%] min-w-0 shrink-0 flex-col overflow-hidden border-l"
              initial={{ opacity: 0, width: "0%" }}
              animate={{ opacity: 1, width: "46%" }}
              exit={{ opacity: 0, width: "0%" }}
              key="changes"
              transition={transition}
            >
              <div className="flex min-w-0 items-center gap-2 border-b px-2 py-2">
                <Button
                  aria-label="Back to workspace details"
                  onClick={() => changeView("details")}
                  size="icon-xs"
                  variant="ghost"
                >
                  <ArrowLeft />
                </Button>
                <span className="text-sm font-medium">Changes</span>
                <span className="mr-auto truncate text-xs text-muted-foreground">
                  {compare}
                </span>
                {refresh}
                <Button
                  aria-label="Close changes"
                  onClick={() => changeView()}
                  size="icon-xs"
                  variant="ghost"
                >
                  <X />
                </Button>
              </div>
              {diff()}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
      <Sheet
        open={view === "changes" && !dockDiff}
        onOpenChange={(open) => {
          if (!open && !dockDiff) changeView()
        }}
      >
        <SheetContent className="w-[min(100%,44rem)] gap-0 sm:max-w-none">
          <SheetHeader className="border-b pr-14">
            <SheetTitle className="flex items-center gap-2">
              <Button
                aria-label="Back to workspace details"
                onClick={() => changeView("details")}
                size="icon-xs"
                variant="ghost"
              >
                <ArrowLeft />
              </Button>
              Changes
              {refresh}
            </SheetTitle>
            <SheetDescription>{compare || "Checkout diff"}</SheetDescription>
          </SheetHeader>
          {diff()}
        </SheetContent>
      </Sheet>
    </LayoutGroup>
  )
}
