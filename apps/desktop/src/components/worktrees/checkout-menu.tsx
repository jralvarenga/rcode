import {
  GitBranch,
  GitBranchPlus,
  GitPullRequest,
  GitPullRequestDraft,
} from "lucide-react"
import { type ReactElement, type ReactNode, useState } from "react"

import {
  type MenuGroup,
  type MenuItem,
  SearchMenu,
} from "@/components/worktrees/search-menu"
import { useBranches } from "@/hooks/chat/use-branches"
import {
  useOpenPullRequests,
  useWorktrees,
} from "@/hooks/worktrees/use-worktrees"
import { filterBranches, normalizeBranchName } from "@/lib/chat/branches"
import { findHolder, worktreeName } from "@/lib/worktrees/describe"
import type { OpenPullRequest, Worktree } from "@/models/worktree"

/** A repository can have thousands. The search finds the rest. */
const MAX_BRANCHES = 50

interface Props {
  trigger: ReactElement
  children: ReactNode
  /** Where it will be checked out, or the repository of a new worktree. */
  folder: string
  /** What is there now. A new worktree has nothing yet. */
  current?: string
  onBranch: (name: string) => void
  onPullRequest: (pullRequest: OpenPullRequest) => void
  onCreate?: (name: string) => void
  /** Goes to the worktree that has the branch, since only one can. */
  onHolder?: (worktree: Worktree) => void
  /** Uncommitted files, which git takes along. */
  changed?: number
}

/** Finds a branch or an open pull request to check out. */
export function CheckoutMenu({
  trigger,
  children,
  folder,
  current,
  onBranch,
  onPullRequest,
  onCreate,
  onHolder,
  changed = 0,
}: Props) {
  const [open, setOpen] = useState(false)
  const { data: branches } = useBranches(folder, open).branches
  const pullRequests = useOpenPullRequests(open ? folder : undefined)
  const { data: worktrees } = useWorktrees(folder, open)

  /** Says where a branch is, and goes there instead when it's taken. */
  function place(
    branch: string,
    onFree: () => void
  ): Pick<MenuItem, "hint" | "isDisabled" | "onSelect"> {
    // A new worktree can't take the branch of any, this folder's included.
    const holder = findHolder(
      worktrees ?? [],
      branch,
      current === undefined ? undefined : folder
    )
    return {
      hint: holder && `in ${worktreeName(holder)}`,
      isDisabled: holder && !onHolder,
      onSelect: () => (holder ? onHolder?.(holder) : onFree()),
    }
  }

  function getGroups(query: string, typed: string): MenuGroup[] {
    const names = branches?.names ?? []
    const found = filterBranches(names, query, current ?? "")
    const created = normalizeBranchName(typed)
    const words = query.split(/\s+/)
    const open = (pullRequests.data ?? []).filter((pullRequest) => {
      const { number, title, headRefName } = pullRequest
      const text = `#${number} ${title} ${headRefName}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
    return [
      {
        label: "Open pull requests",
        items: open.map((pullRequest) => {
          const { number, title, headRefName, isDraft } = pullRequest
          // A fork's branch can be called like one that is here.
          const isHere = !pullRequest.isCrossRepository
          const choose = () => onPullRequest(pullRequest)
          return {
            id: `#${number}`,
            icon: isDraft ? (
              <GitPullRequestDraft className="text-muted-foreground" />
            ) : (
              <GitPullRequest className="text-success" />
            ),
            label: `#${number} ${title}`,
            detail: headRefName,
            isSelected: isHere && headRefName === current,
            ...(isHere ? place(headRefName, choose) : { onSelect: choose }),
          }
        }),
      },
      {
        label: "Branches",
        items: found.branches.slice(0, MAX_BRANCHES).map((name) => ({
          id: name,
          icon: <GitBranch className="text-muted-foreground" />,
          label: name,
          isMono: true,
          isSelected: name === current,
          ...place(name, () => onBranch(name)),
        })),
      },
      {
        items:
          onCreate && created && !names.includes(created)
            ? [
                {
                  id: "create",
                  icon: <GitBranchPlus className="text-muted-foreground" />,
                  label: `Create ${created}`,
                  onSelect: () => onCreate(created),
                },
              ]
            : [],
      },
    ]
  }

  return (
    <SearchMenu
      empty={branches ? "Nothing matches." : "Reading branches…"}
      footer={
        changed > 0
          ? () => (
              <p className="px-2 py-1 text-xs text-muted-foreground">
                {changed === 1
                  ? "1 uncommitted file comes along."
                  : `${changed} uncommitted files come along.`}
              </p>
            )
          : undefined
      }
      getGroups={getGroups}
      onOpenChange={setOpen}
      searchLabel={
        onCreate
          ? "Find or create a branch, or find a PR"
          : "Find a branch or PR"
      }
      trigger={trigger}
    >
      {children}
    </SearchMenu>
  )
}
