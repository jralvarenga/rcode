import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/ui/components/tabs"
import { ChevronDown, Folder, FolderGit2 } from "lucide-react"
import { useMemo } from "react"

import { BaseList } from "@/components/worktrees/base-list"
import { CheckoutList } from "@/components/worktrees/checkout-list"
import { MenuPopover } from "@/components/worktrees/menu-popover"
import { WorktreeList } from "@/components/worktrees/worktree-list"
import { useBranches } from "@/hooks/chat/use-branches"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useCheckout } from "@/hooks/worktrees/use-checkout"
import {
  useWorktreeStatus,
  useWorktrees,
} from "@/hooks/worktrees/use-worktrees"
import {
  chatsIn,
  checkedOut,
  findUsed,
  workspaceName,
} from "@/lib/worktrees/describe"
import { toWorkspace } from "@/lib/worktrees/workspace"
import type { Workspace } from "@/models/chat"

interface Props {
  /** The project's folder. */
  folder: string
  /** Where the agent works. Missing until its worktree is made. */
  checkout: string | undefined
  workspace: Workspace
  /** Changes where a new chat works. A chat that was sent keeps its own. */
  onChoose?: (workspace: Workspace) => void
}

/**
 * The worktree a chat works in and the branch it's on, in one row that changes
 * either. In a chat that was sent, another worktree starts a new chat there.
 */
export function ChatWorktree({ folder, checkout, workspace, onChoose }: Props) {
  const { data: worktrees } = useWorktrees(folder)
  const { data: branches } = useBranches(folder, true).branches
  const used = findUsed(worktrees ?? [], workspace)
  const isGone = workspace.kind === "worktree" && (!used || used.isMissing)
  const place = isGone ? undefined : checkout
  const { data: status } = useWorktreeStatus(place)
  const change = useCheckout(place)
  const startChat = useStartChat()
  const { active } = useChatList()
  const isBusy = useMemo(
    () =>
      place !== undefined &&
      chatsIn(
        place,
        active.projects.flatMap(({ recentChats }) => recentChats)
      ).some(({ activity }) => activity),
    [active, place]
  )
  if (!worktrees) return null

  const choose = (next: Workspace) =>
    onChoose ? onChoose(next) : void startChat(folder, next)
  const base =
    workspace.kind === "new"
      ? (workspace.base ?? branches?.main ?? branches?.current ?? undefined)
      : undefined
  const target = change.isPending ? change.variables : undefined
  const Icon = workspace.kind === "checkout" ? Folder : FolderGit2
  const on = target
    ? target.kind === "pullRequest"
      ? `#${target.number}`
      : target.name
    : used && checkedOut(used)
  const notice = isGone
    ? "This worktree was removed. Your next message brings it back."
    : isBusy
      ? "An agent is working here. You can switch when it’s done."
      : !place && !onChoose
        ? "The worktree is being made."
        : undefined

  return (
    <div className="flex min-w-0 flex-col">
      <MenuPopover
        content={(close) => (
          <Tabs className="gap-0" defaultValue="branch">
            <TabsList className="m-2 mb-0 w-auto">
              <TabsTrigger value="branch">Branch</TabsTrigger>
              <TabsTrigger value="worktree">Worktree</TabsTrigger>
            </TabsList>
            <TabsContent value="branch">
              {notice ? (
                <p className="p-4 text-sm text-muted-foreground">{notice}</p>
              ) : place ? (
                <CheckoutList
                  changed={status?.changed}
                  current={used?.branch ?? ""}
                  folder={place}
                  onBranch={(name) => change.mutate({ kind: "branch", name })}
                  onCreate={(name) => change.mutate({ kind: "create", name })}
                  onDone={close}
                  onHolder={(worktree) => choose(toWorkspace(worktree))}
                  onPullRequest={({ number }) =>
                    change.mutate({ kind: "pullRequest", number })
                  }
                />
              ) : (
                <BaseList
                  folder={folder}
                  onChange={(base) => choose({ kind: "new", base })}
                  onDone={close}
                  value={base}
                />
              )}
            </TabsContent>
            <TabsContent value="worktree">
              <WorktreeList
                folder={folder}
                hint={onChoose ? undefined : "Start a new chat in…"}
                onChange={choose}
                onDone={close}
                value={workspace}
                worktrees={worktrees}
              />
            </TabsContent>
          </Tabs>
        )}
        trigger={
          <Button
            className="h-auto w-full min-w-0 justify-start gap-2 px-2 py-1.5 text-left font-normal"
            disabled={change.isPending}
            size="sm"
            variant="ghost"
          />
        }
      >
        {target ? (
          <Spinner className="shrink-0" />
        ) : (
          <Icon aria-hidden="true" className="shrink-0" />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{workspaceName(workspace)}</span>
          <span className="truncate text-xs text-muted-foreground" title={on}>
            {isGone ? (
              "Removed"
            ) : on ? (
              <span className="font-mono">{on}</span>
            ) : base ? (
              <>
                New branch from <span className="font-mono">{base}</span>
              </>
            ) : (
              "New branch"
            )}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
        />
      </MenuPopover>
      {change.error && (
        <p
          className="px-2 py-1 text-xs wrap-anywhere text-destructive"
          role="alert"
        >
          {change.error instanceof Error
            ? change.error.message
            : String(change.error)}
        </p>
      )}
    </div>
  )
}
