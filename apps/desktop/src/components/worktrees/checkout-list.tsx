import {
  GitBranch,
  GitBranchPlus,
  GitPullRequest,
  GitPullRequestDraft,
} from "lucide-react"

import {
  type MenuGroup,
  type MenuItem,
  SearchList,
} from "@/components/worktrees/search-list"
import { useBranches } from "@/hooks/chat/use-branches"
import {
  useOpenPullRequests,
  useWorktreeBranches,
  useWorktrees,
} from "@/hooks/worktrees/use-worktrees"
import { filterBranches, normalizeBranchName } from "@/lib/chat/branches"
import { findHolder, worktreeName } from "@/lib/worktrees/describe"
import type { OpenPullRequest, Worktree } from "@/models/worktree"

/** A repository can have thousands. The search finds the rest. */
const MAX_BRANCHES = 50

interface Props {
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
  onDone: () => void
}

/** The branches of a worktree, then any other, to check out. */
export function CheckoutList({
  folder,
  current,
  onBranch,
  onPullRequest,
  onCreate,
  onHolder,
  changed = 0,
  onDone,
}: Props) {
  const { data: branches } = useBranches(folder, true).branches
  const pullRequests = useOpenPullRequests(folder)
  const { data: worktrees } = useWorktrees(folder)
  const { data: used = [] } = useWorktreeBranches(
    current === undefined ? undefined : folder
  )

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

  /** A branch to check out, with its pull request if it has an open one. */
  function toItem(name: string): MenuItem {
    const pullRequest = pullRequests.data?.find(
      ({ headRefName, isCrossRepository }) =>
        headRefName === name && !isCrossRepository
    )
    const placed = place(name, () => onBranch(name))
    return {
      id: name,
      icon: <GitBranch className="text-muted-foreground" />,
      label: name,
      isMono: true,
      isSelected: name === current,
      ...placed,
      hint: placed.hint ?? (pullRequest && `#${pullRequest.number}`),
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
    const here = used
      .map(({ name }) => name)
      .filter((name) => name.toLowerCase().includes(query))
    return [
      { label: "In this worktree", items: here.map(toItem) },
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
        label: here.length ? "Other branches" : "Branches",
        items: found.branches
          .filter((name) => !here.includes(name))
          .slice(0, MAX_BRANCHES)
          .map(toItem),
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
    <SearchList
      empty={branches ? "Nothing matches." : "Reading branches…"}
      footer={
        (onCreate || changed > 0) && (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {[
              onCreate && "Type a new name to create a branch.",
              changed > 0 &&
                (changed === 1
                  ? "1 uncommitted file comes along."
                  : `${changed} uncommitted files come along.`),
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )
      }
      getGroups={getGroups}
      onDone={onDone}
      searchLabel={
        onCreate
          ? "Find or create a branch, or find a PR"
          : "Find a branch or PR"
      }
    />
  )
}
