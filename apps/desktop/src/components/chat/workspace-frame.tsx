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
import {
  ArrowLeft,
  ExternalLink,
  Globe,
  List,
  RotateCw,
  Smartphone,
  X,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import {
  lazy,
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { AppTopbar } from "@/components/app-topbar"
import { BrowserPanel } from "@/components/browser/browser-view"
import { PanelResizer } from "@/components/chat/panel-resizer"
import { PlanDocument } from "@/components/chat/plan-document"
import { WorkspaceDetails } from "@/components/chat/workspace/workspace-details"
import { DevicesView } from "@/components/devices/devices-view"
import { GitDialogs } from "@/components/git/git-dialogs"
import { LoadFailed } from "@/components/load-failed"
import { MiniPlayer } from "@/components/preview/mini-player"
import { SideChatsButton } from "@/components/side-chats/side-chats-button"
import { TerminalButton } from "@/components/terminal/terminal-button"
import { TerminalDrawer } from "@/components/terminal/terminal-drawer"
import { TopbarAction } from "@/components/topbar-action"
import { usePreviewPlace } from "@/hooks/browser/use-preview-place"
import { useBranches } from "@/hooks/chat/use-branches"
import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import { useWorkspaceChanges } from "@/hooks/chat/use-workspace-changes"
import { useWorkspaceChoice } from "@/hooks/worktrees/use-workspace-choice"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { openInNewTab } from "@/lib/browser/engine"
import { openPlayer } from "@/lib/browser/player-store"
import { currentTabOf, useBrowserStore } from "@/lib/browser/store"
import { changeDraft } from "@/lib/chat/drafts"
import { openLinkDialog } from "@/lib/chat/link-dialog"
import { openLinkIssueDialog } from "@/lib/chat/link-issue-dialog"
import { fitPanel } from "@/lib/chat/panel-width"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import {
  useWorkspacePanel,
  type WorkspaceView,
} from "@/lib/chat/workspace-panel"
import { useOwnChatWindow } from "@/lib/chat-windows/context"
import { useChatWindow } from "@/lib/chat-windows/windows"
import { useHost } from "@/lib/host/host"
import { isDesktopApp } from "@/lib/platform"
import { useProjectStore } from "@/lib/projects/store"
import { APP_SCOPE, projectScope } from "@/lib/terminal/store"
import { findUsed } from "@/lib/worktrees/describe"
import { workFolder } from "@/lib/worktrees/workspace"
import type { Workspace } from "@/models/chat"

const Diff = lazy(() => import("@/components/chat/workspace/workspace-diff"))
const File = lazy(() => import("@/components/chat/workspace/workspace-file"))
const loading = (
  <p className="p-4 text-sm text-muted-foreground" role="status">
    Reading changes…
  </p>
)

/** The docked details card's width, and the gap it keeps from the edges. */
const DETAILS_WIDTH = 320
const DETAILS_GAP = 8
/** The share of the workspace the docked changes take. */
const DIFF_SHARE = 0.46

/**
 * How a docked panel comes and goes, like the sidebar: the space it takes
 * opens over 300ms `ease-panel` while the panel slides in from the edge and
 * fades in, so the chat beside it gives way in step. The space is a spacer
 * whose width animates, and the panel keeps its own width inside it, so its
 * content never squeezes.
 */
const panel = {
  open: { x: 0, opacity: 1 },
  closed: { x: "100%", opacity: 0 },
}

export function WorkspaceFrame({ children }: { children: ReactNode }) {
  const own = useOwnChatWindow()
  const matched = useMatch({ from: "/_chat", shouldThrow: false })
  const params = useParams({ strict: false })
  // A chat window shows its own chat, whatever the main window's address.
  const route = own ? true : matched
  const chatId = own ? own.chatId : params.chatId
  const projectId = own ? undefined : params.projectId
  const draftId = useChatStore((state) => state.draftId)
  const id = chatId ?? draftId
  // The main window leaves a chat that is in its own window alone.
  const isAway = Boolean(useChatWindow(own ? undefined : chatId))
  const saved = useChatStore(({ chats }) => Boolean(chats[id]))
  const chatFolder = useChatStore(({ chats }) => chats[id]?.folder)
  const chatWorktree = useChatStore(({ chats }) => chats[id]?.worktree)
  const isMaking = useChatStore(({ chats }) => Boolean(chats[id]?.newWorktree))
  const chatBranch = useChatStore(({ chats }) => chats[id]?.branch)
  const context = useChatStore(({ chats }) => chats[id]?.context)
  const links = useChatStore(({ chats }) => chats[id]?.pullRequests)
  const issues = useChatStore(({ chats }) => chats[id]?.issues)
  // A side chat lists the ones of its own chat, to go from one to another.
  const sideParent = useChatStore(({ chats }) => {
    const parentId = chats[id]?.sideOf?.chatId ?? id
    const parent = chats[parentId]
    // It asks about what was said, in a checkout that is there.
    return parent?.turns.length && !parent.newWorktree ? parentId : undefined
  })
  const hasDraft = useChatStore(({ drafts }) => Boolean(drafts[id]))
  const draftFolder = useChatStore(({ drafts }) => drafts[id]?.folder)
  const preferredFolder = usePreferences((state) => state.folder)
  const folder = saved ? chatFolder : hasDraft ? draftFolder : preferredFolder
  const draft = useWorkspaceChoice(id, folder)
  const workspace: Workspace = !saved
    ? draft.workspace
    : chatWorktree
      ? { kind: "worktree", path: chatWorktree, branch: chatBranch }
      : { kind: isMaking ? "new" : "checkout" }
  const scope =
    route && !isAway && (!chatId || saved || hasDraft) ? id : undefined
  const inWorktree = workspace.kind === "worktree"
  const trees = useWorktrees(folder, Boolean(scope) && inWorktree)
  const used = trees.data && findUsed(trees.data, workspace)
  // Settling deletes a chat's worktree. When the list can't be read, it may
  // still be there.
  const isThere = trees.isLoadingError || (used && !used.isMissing)
  const isGone = inWorktree && Boolean(trees.data) && !isThere
  // One that is gone or isn't made yet has nothing to read.
  const checkout = inWorktree
    ? isThere
      ? workspace.path
      : undefined
    : workspace.kind === "new"
      ? undefined
      : folder
  const projectFolder = useProjectStore(
    ({ projects }) =>
      projects.find((project) => project.id === projectId)?.folders[0] ??
      // One that was never added goes by its folder.
      projectId
  )
  // The list knows it before the chat's messages are read.
  const listedFolder = useChatStore((state) => {
    const chat = state.chats[id] ?? state.saved[id]
    return chat && workFolder(chat)
  })
  const terminal = isAway
    ? { scope: APP_SCOPE }
    : route
      ? // A worktree that is gone or isn't made yet leaves the project's own folder.
        {
          scope: id,
          folder: isGone ? folder : (listedFolder ?? checkout ?? folder),
          chatId: scope,
        }
      : projectId
        ? { scope: projectScope(projectId), folder: projectFolder }
        : { scope: APP_SCOPE }
  const selection = useWorkspacePanel((state) => state.selection)
  const select = useWorkspacePanel((state) => state.select)
  const openFile = useWorkspacePanel((state) => state.openFile)
  // Its agent opened a device, and the person hasn’t chosen a view since.
  const hasDevice = useWorkspacePanel(({ withDevice }) =>
    withDevice.includes(id)
  )
  const { showInTab } = usePreviewPlace()
  // The browser runs in this app, and shows in its main window only, like
  // the player over the chat.
  const isAnotherComputer = useHost(({ computer }) => Boolean(computer))
  const hasBrowser = isDesktopApp && !isAnotherComputer && !own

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
  const dockDevices = width >= 640
  const deviceWidth = Math.min(340, Math.round(width * 0.42))
  const requested =
    hasDevice && dockDevices
      ? "devices"
      : selection?.scope === scope
        ? selection?.view
        : undefined
  const view =
    !scope || requested === "closed" || (requested === "browser" && !hasBrowser)
      ? undefined
      : (requested ?? (dockDetails ? "details" : undefined))
  const changeView = (next: WorkspaceView | "closed" = "closed") => {
    if (scope) select(scope, next)
  }
  const workspaceView =
    view === "details" || view === "changes" ? view : undefined
  const dockPlans = width >= 640
  const dockBrowser = width >= 760
  const browserShare = useWorkspacePanel((state) => state.browserShare)
  const browserWidth = fitPanel(browserShare, width)
  const [isResizing, setResizing] = useState(false)
  const planWidth = Math.min(480, Math.round(width * 0.45))
  const planPanel = () => (
    <PlanDocument
      chatId={id}
      planId={selection?.planId}
      onClose={() => changeView()}
    />
  )
  const dockFile = width >= 900
  const filePanel = () => (
    <Suspense fallback={loading}>
      <File
        chatId={id}
        file={selection?.file}
        folder={checkout}
        onClose={() => changeView()}
      />
    </Suspense>
  )
  const reduceMotion = useReducedMotion()
  const transition = {
    duration: reduceMotion ? 0 : 0.2,
    ease: "easeOut" as const,
  }
  // `ease-panel`, the sidebar's curve and length.
  const slide = {
    duration: reduceMotion ? 0 : 0.3,
    ease: [0.32, 0.72, 0, 1] as const,
  }

  const branches = useBranches(
    scope ? checkout : undefined,
    Boolean(workspaceView)
  )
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
  const changes = useWorkspaceChanges(checkout, current, base, workspaceView)

  const details = (docked: boolean) => (
    <WorkspaceDetails
      chatId={id}
      context={context}
      changes={changes}
      docked={docked}
      checkout={checkout}
      folder={folder}
      key={JSON.stringify([scope, folder])}
      onChanges={() => changeView("changes")}
      onLinkPullRequest={
        saved
          ? () => {
              if (!docked) changeView()
              openLinkDialog({ id, folder })
            }
          : undefined
      }
      issues={issues ?? []}
      onLinkIssue={
        saved
          ? () => {
              if (!docked) changeView()
              openLinkIssueDialog(id)
            }
          : undefined
      }
      onFiles={checkout ? () => openFile(id) : undefined}
      onPlans={saved ? () => changeView("plan") : undefined}
      onClose={() => changeView()}
      onFolderChange={
        saved
          ? undefined
          : (next) => {
              usePreferences.getState().chooseFolder(next)
              if (hasDraft) changeDraft(id, { folder: next })
            }
      }
      onWorkspaceChange={saved ? undefined : draft.choose}
      pullRequests={pullRequests}
      branchPullRequest={branchPullRequest}
      workspace={workspace}
    />
  )
  const diff = () => (
    <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
      {isGone ? (
        <p className="p-4 text-sm text-muted-foreground">
          This worktree was removed. Your next message brings it back.
        </p>
      ) : changes.data ? (
        <Suspense fallback={loading}>
          <Diff changes={changes.data} chatId={id} />
        </Suspense>
      ) : changes.data === null ? (
        <p className="p-4 text-sm text-muted-foreground">
          This checkout is outside a Git repository.
        </p>
      ) : changes.isError ? (
        <LoadFailed
          className="p-4"
          refetch={changes.refetch}
          title="Couldn’t read the changes"
        >
          Changes aren’t available right now.
        </LoadFailed>
      ) : (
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

  const browserPanel = () =>
    scope && (
      <BrowserPanel
        actions={(tab) => (
          <>
            {tab && (
              <TopbarAction
                label="Open in a tab"
                onClick={() => {
                  showInTab(scope, { kind: "browser", tabId: tab.id })
                }}
              >
                <ExternalLink />
              </TopbarAction>
            )}
            <TopbarAction label="Close browser" onClick={() => changeView()}>
              <X />
            </TopbarAction>
          </>
        )}
        chatId={scope}
        onFloat={(tabId) => {
          openPlayer(scope, { kind: "browser", tabId })
          changeView()
        }}
      />
    )
  const toggleBrowser = () => {
    if (!scope) return
    if (view === "browser") {
      changeView()
      return
    }
    const tabId =
      currentTabOf(useBrowserStore.getState(), scope)?.id ?? openInNewTab(scope)
    if (usePreferences.getState().browserIn === "tab") {
      showInTab(scope, { kind: "browser", tabId })
    } else changeView("browser")
  }
  const moveDevices = () => {
    if (scope) showInTab(scope, { kind: "devices" })
  }
  const toggleDevices = () => {
    if (view === "devices") changeView()
    // A chat's own window has no tabs, so it always shows them beside the chat.
    else if (!own && usePreferences.getState().devicesIn === "tab")
      moveDevices()
    else changeView("devices")
  }

  const devicePanel = () => (
    <DevicesView
      compact
      chatId={scope}
      // Dragging follows the main window's pointer, which a chat's own window
      // doesn't share.
      onMoveToTab={own ? undefined : moveDevices}
      onFloat={
        hasBrowser && scope
          ? (device) => {
              openPlayer(scope, { kind: "device", ...device })
              changeView()
            }
          : undefined
      }
      actions={
        <>
          <TopbarAction label="Open Devices in a tab" onClick={moveDevices}>
            <ExternalLink />
          </TopbarAction>
          <TopbarAction
            label="Close Devices panel"
            onClick={() => changeView()}
          >
            <X />
          </TopbarAction>
        </>
      }
    />
  )

  return (
    <>
      <AppTopbar
        terminal={<TerminalButton {...terminal} />}
        browser={
          scope &&
          hasBrowser && (
            <TopbarAction
              label={view === "browser" ? "Hide browser" : "Show browser"}
              aria-expanded={view === "browser"}
              className="aria-expanded:bg-accent aria-expanded:text-foreground"
              onClick={toggleBrowser}
            >
              <Globe />
            </TopbarAction>
          )
        }
        devices={
          scope && (
            <>
              {sideParent && <SideChatsButton chatId={sideParent} />}
              <TopbarAction
                label={view === "devices" ? "Hide devices" : "Show devices"}
                aria-expanded={view === "devices"}
                className="aria-expanded:bg-accent aria-expanded:text-foreground"
                onClick={toggleDevices}
              >
                <Smartphone />
              </TopbarAction>
            </>
          )
        }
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
                aria-expanded={!!workspaceView}
                render={
                  <Button
                    className="text-muted-foreground data-[active=true]:bg-accent data-[active=true]:text-foreground"
                    data-active={Boolean(workspaceView)}
                    size="icon-sm"
                    title="Workspace details"
                    variant="ghost"
                    onClick={() => {
                      if (dockDetails || view === "changes")
                        changeView(workspaceView ? "closed" : "details")
                    }}
                  />
                }
              >
                <motion.span
                  className="inline-flex"
                  animate={{ scale: workspaceView ? 0.9 : 1 }}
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
                {!dockDetails && details(false)}
              </PopoverContent>
            </Popover>
          )
        }
      />
      <div className="relative flex min-h-0 min-w-0 flex-1" ref={body}>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {children}
          {scope && hasBrowser && <MiniPlayer chatId={scope} view={view} />}
        </div>
        <AnimatePresence initial={false}>
          {view === "details" && dockDetails && (
            <motion.div
              animate="open"
              className="relative shrink-0 overflow-hidden"
              exit="closed"
              initial="closed"
              key="details"
              transition={slide}
              variants={{
                open: { width: DETAILS_WIDTH + DETAILS_GAP },
                closed: { width: 0 },
              }}
            >
              <motion.aside
                aria-label="Workspace details"
                className="absolute top-2 right-2 flex max-h-[calc(100%_-_1rem)] flex-col overflow-hidden rounded-xl border bg-popover shadow-sm will-change-[transform,opacity]"
                style={{ width: DETAILS_WIDTH }}
                transition={slide}
                variants={panel}
              >
                <div className="scroll-fade overflow-y-auto p-1.5">
                  {details(true)}
                </div>
              </motion.aside>
            </motion.div>
          )}
          {view === "devices" && dockDevices && (
            <motion.div
              animate="open"
              className="relative shrink-0 overflow-hidden"
              exit="closed"
              initial="closed"
              key="devices"
              transition={slide}
              variants={{
                open: { width: deviceWidth },
                closed: { width: 0 },
              }}
            >
              <motion.aside
                aria-label="Chat device panel"
                className="absolute inset-y-0 right-0 flex min-w-0 flex-col overflow-hidden border-l bg-background will-change-[transform,opacity]"
                style={{ width: deviceWidth }}
                transition={slide}
                variants={panel}
              >
                {devicePanel()}
              </motion.aside>
            </motion.div>
          )}
          {view === "browser" && dockBrowser && (
            <motion.div
              animate="open"
              className="relative shrink-0 overflow-hidden"
              exit="closed"
              initial="closed"
              key="browser"
              transition={isResizing ? { duration: 0 } : slide}
              variants={{
                open: { width: browserWidth },
                closed: { width: 0 },
              }}
            >
              <motion.aside
                aria-label="Chat browser"
                className="absolute inset-y-0 right-0 flex min-w-0 flex-col overflow-hidden border-l bg-background will-change-[transform,opacity]"
                style={{ width: browserWidth }}
                transition={slide}
                variants={panel}
              >
                {browserPanel()}
              </motion.aside>
              <PanelResizer
                onResizing={setResizing}
                share={browserWidth / width}
                width={width}
              />
            </motion.div>
          )}
          {view === "plan" && dockPlans && (
            <motion.aside
              animate="open"
              aria-label="Chat plans"
              className="relative flex min-h-0 shrink-0 flex-col overflow-hidden border-l"
              exit="closed"
              initial="closed"
              key="plans"
              transition={slide}
              variants={{ open: { width: planWidth }, closed: { width: 0 } }}
            >
              {planPanel()}
            </motion.aside>
          )}
          {view === "file" && dockFile && (
            <motion.div
              animate="open"
              className="relative shrink-0 overflow-hidden"
              exit="closed"
              initial="closed"
              key="file"
              transition={slide}
              variants={{
                open: { width: `${DIFF_SHARE * 100}%` },
                closed: { width: "0%" },
              }}
            >
              <motion.aside
                aria-label="Chat files"
                className="absolute inset-y-0 right-0 flex min-w-0 flex-col overflow-hidden border-l will-change-[transform,opacity]"
                style={{ width: width * DIFF_SHARE }}
                transition={slide}
                variants={panel}
              >
                {filePanel()}
              </motion.aside>
            </motion.div>
          )}
          {view === "changes" && dockDiff && (
            <motion.div
              animate="open"
              className="relative shrink-0 overflow-hidden"
              exit="closed"
              initial="closed"
              key="changes"
              transition={slide}
              variants={{
                open: { width: `${DIFF_SHARE * 100}%` },
                closed: { width: "0%" },
              }}
            >
              <motion.aside
                aria-label="Checkout changes"
                className="absolute inset-y-0 right-0 flex min-w-0 flex-col overflow-hidden border-l will-change-[transform,opacity]"
                style={{ width: width * DIFF_SHARE }}
                transition={slide}
                variants={panel}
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
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <TerminalDrawer {...terminal} />
      <GitDialogs />
      <Sheet
        open={view === "devices" && !dockDevices}
        onOpenChange={(open) => {
          if (!open && view === "devices" && !dockDevices) changeView()
        }}
      >
        <SheetContent
          className="w-[min(100%,22rem)] gap-0 sm:max-w-none"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">Devices</SheetTitle>
          {devicePanel()}
        </SheetContent>
      </Sheet>
      <Sheet
        open={view === "browser" && !dockBrowser}
        onOpenChange={(open) => {
          if (!open && view === "browser" && !dockBrowser) changeView()
        }}
      >
        <SheetContent
          className="w-[min(100%,44rem)] gap-0 sm:max-w-none"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">Browser</SheetTitle>
          {browserPanel()}
        </SheetContent>
      </Sheet>
      <Sheet
        open={view === "plan" && !dockPlans}
        onOpenChange={(open) => {
          if (!open && view === "plan" && !dockPlans) changeView()
        }}
      >
        <SheetContent
          className="w-[min(100%,32rem)] gap-0 sm:max-w-none"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">Plans</SheetTitle>
          {planPanel()}
        </SheetContent>
      </Sheet>
      <Sheet
        open={view === "file" && !dockFile}
        onOpenChange={(open) => {
          if (!open && view === "file" && !dockFile) changeView()
        }}
      >
        <SheetContent
          className="w-[min(100%,44rem)] gap-0 sm:max-w-none"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">Files</SheetTitle>
          {filePanel()}
        </SheetContent>
      </Sheet>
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
    </>
  )
}
