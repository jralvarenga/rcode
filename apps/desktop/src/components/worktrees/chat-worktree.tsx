import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { ChevronDown, GitBranch } from "lucide-react"
import { useMemo } from "react"

import { BaseList } from "@/components/worktrees/base-list"
import { CheckoutList } from "@/components/worktrees/checkout-list"
import { MenuPopover } from "@/components/worktrees/menu-popover"
import { WorktreePicker } from "@/components/worktrees/worktree-picker"
import { useBranches } from "@/hooks/chat/use-branches"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useCheckout } from "@/hooks/worktrees/use-checkout"
import {
  useWorktreeStatus,
  useWorktrees,
} from "@/hooks/worktrees/use-worktrees"
import { chatsIn, checkedOut, findUsed } from "@/lib/worktrees/describe"
import { toWorkspace } from "@/lib/worktrees/workspace"
import type { Workspace } from "@/models/chat"

/** The panel's own rows, with the arrow at the end. */
const row =
  "h-8 w-full min-w-0 justify-start gap-2 px-2 font-normal [&>svg:last-child]:ml-auto"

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
 * The worktree a chat works in and the branch it's on, a row each, which open a
 * list to change it. In a chat that was sent, another worktree starts a new chat there.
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
  const on = target
    ? target.kind === "pullRequest"
      ? `#${target.number}`
      : target.name
    : used
      ? checkedOut(used)
      : workspace.kind === "worktree"
        ? workspace.branch
        : undefined
  const notice = isGone
    ? "This worktree was removed. Your next message brings it back."
    : isBusy
      ? "An agent is working here. You can switch when it’s done."
      : !place && !onChoose
        ? "The worktree is being made."
        : undefined

  return (
    <div className="flex min-w-0 flex-col">
      <WorktreePicker
        folder={folder}
        hint={onChoose ? undefined : "Start a new chat in…"}
        onChange={choose}
        triggerClassName={row}
        value={workspace}
        worktrees={worktrees}
      />
      <MenuPopover
        content={(close) =>
          place ? (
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
          )
        }
        trigger={
          <Button
            aria-label={`Branch: ${on ?? base ?? "new"}`}
            className={row}
            disabled={change.isPending || notice !== undefined}
            size="sm"
            title={notice ?? on}
            variant="ghost"
          />
        }
      >
        {target ? (
          <Spinner className="shrink-0" />
        ) : (
          <GitBranch aria-hidden="true" className="shrink-0" />
        )}
        <span className="truncate">
          {on ? (
            <span className="font-mono">{on}</span>
          ) : base ? (
            <>
              From <span className="font-mono">{base}</span>
            </>
          ) : (
            "New branch"
          )}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
        />
      </MenuPopover>
      {isGone && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          Removed. Your next message brings it back.
        </p>
      )}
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
