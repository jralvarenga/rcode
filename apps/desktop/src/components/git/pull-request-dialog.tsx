import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { Switch } from "@repo/ui/components/switch"
import { Textarea } from "@repo/ui/components/textarea"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { Sparkles } from "lucide-react"
import { useId, useState } from "react"

import { useBranches } from "@/hooks/chat/use-branches"
import { useAgentWorking } from "@/hooks/git/use-agent-working"
import {
  useCreatePullRequest,
  useSuggestPullRequest,
} from "@/hooks/git/use-git-mutations"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import {
  describeUncommitted,
  planGitActions,
  pullRequestText,
  uniqueBranch,
} from "@/lib/git/actions"
import { fetchBranchCommits, fetchUpstream } from "@/lib/git/commands"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"
import { hasModifier } from "@/lib/platform"
import { hostWords, pullRequestTerm } from "@/lib/pull-requests/hosts"
import { branchName } from "@/lib/worktrees/branch-name"
import type { GitStatus } from "@/models/git"

interface Props {
  target: GitTarget
  open: boolean
}

/**
 * Opens a pull request (a merge request on GitLab) for the chat's branch, its
 * text taken from the branch's commits, or written by the chat's model. It
 * pushes first when the branch needs it, and keeps what was written when it
 * fails.
 */
export function PullRequestDialog({ target, open }: Props) {
  const { data } = useGitStatus(target.checkout, true)
  const noun = pullRequestTerm(data?.host ?? undefined)
  const create = useCreatePullRequest(target, noun)
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !create.isPending) closeGitDialog()
      }}
      open={open}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-lg">
        {data ? (
          <PullRequestForm
            create={create}
            noun={noun}
            status={data}
            target={target}
          />
        ) : (
          <div aria-hidden="true" className="flex flex-col gap-3">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-9" />
            <Skeleton className="h-32" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

interface FormProps {
  target: GitTarget
  status: GitStatus
  noun: string
  create: ReturnType<typeof useCreatePullRequest>
}

function PullRequestForm({ target, status, noun, create }: FormProps) {
  const id = useId()
  const { chatId, checkout } = target
  const chatTitle = useChatStore(
    ({ chats, saved }) => chats[chatId]?.title ?? saved[chatId]?.title ?? ""
  )
  const isAgentWorking = useAgentWorking(checkout)
  const { data: branches } = useBranches(checkout, true).branches
  // The branch it opened on, so a switch meanwhile is refused, not followed.
  const [branch, setBranch] = useState(status.branch)
  const [newName, setNewName] = useState<string>()
  const prefix = usePreferences((state) => state.worktreeBranchPrefix)
  const [base, setBase] = useState(status.defaultBranch ?? "main")
  const [draft, setDraft] = useState(false)
  const [written, setWritten] = useState<{ title?: string; body?: string }>({})
  const commits = useQuery({
    queryKey: ["branch-commits", checkout, base, status.head],
    queryFn: () => fetchBranchCommits(checkout, base),
    enabled: isTauri(),
    meta: { errorTitle: "Couldn’t read the branch’s commits" },
  })
  const upstream = useQuery({
    queryKey: ["pull-request-upstream", checkout, status.remote],
    queryFn: () => fetchUpstream(checkout),
    enabled: isTauri() && status.host === "github",
    staleTime: Number.POSITIVE_INFINITY,
    meta: { errorTitle: "Couldn’t read the repository" },
  })
  const suggest = useSuggestPullRequest(target, noun)
  const isLocating = upstream.isLoading
  const suggested = commits.data
    ? pullRequestText(commits.data, chatTitle)
    : undefined
  const title = written.title ?? suggested?.title ?? ""
  const body = written.body ?? suggested?.body ?? ""
  const plan = planGitActions({ status, isAgentWorking })
  const { pushesFirst } = plan.pullRequest
  // The status can be a moment behind a branch this dialog just made.
  const needsBranch = plan.pullRequest.needsBranch && status.branch === branch
  const newBranch = needsBranch
    ? (
        newName ??
        uniqueBranch(branchName(title, prefix), branches?.names ?? [])
      ).trim()
    : undefined
  const head = newBranch ?? branch
  const uncommitted = describeUncommitted(status.files.length)
  const bases = [
    ...new Set([
      ...(status.defaultBranch ? [status.defaultBranch] : []),
      ...(branches?.names ?? []),
    ]),
  ].filter((name) => name !== head)

  function submit(): void {
    if (create.isPending || suggest.isPending || isLocating || !branch) return
    const problem = !plan.pullRequest.isEnabled
      ? plan.pullRequest.reason
      : !title.trim()
        ? "Write a title first."
        : needsBranch && !newBranch
          ? "Name the new branch."
          : undefined
    if (problem) {
      showError(problem, `Couldn’t open the ${noun}`, { id: "git-pr" })
      return
    }
    create.mutate(
      {
        title,
        body,
        base,
        draft,
        branch,
        pushesFirst,
        newBranch,
        onBranchMade: setBranch,
        upstream: upstream.data ?? null,
      },
      { onSuccess: closeGitDialog }
    )
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <DialogHeader>
        <DialogTitle>Create a {noun}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          From {head}
          {pushesFirst ? `, pushed to ${status.remote} first` : ""}.
          {upstream.data &&
            ` This repository is a fork, so it opens on ${upstream.data}, for everyone there to see.`}
        </DialogDescription>
      </DialogHeader>
      {needsBranch && (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-branch`}>
            New branch
          </label>
          <Input
            className="font-mono text-xs"
            id={`${id}-branch`}
            onChange={(event) => setNewName(event.target.value)}
            spellCheck={false}
            value={newName ?? newBranch}
          />
          <p className="text-sm text-muted-foreground">
            Your commits are on {branch}, so they go on a branch of their own.
          </p>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium" htmlFor={`${id}-title`}>
            Title
          </label>
          <Button
            disabled={create.isPending || suggest.isPending || !head}
            onClick={() => {
              if (!head) return
              suggest.mutate(
                { head, base },
                { onSuccess: ({ title, body }) => setWritten({ title, body }) }
              )
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            {suggest.isPending ? <Spinner /> : <Sparkles aria-hidden="true" />}
            {suggest.isPending ? "Writing…" : "Write it for me"}
          </Button>
        </div>
        {commits.isPending && written.title === undefined ? (
          <Skeleton className="h-9" />
        ) : (
          <Input
            autoFocus
            id={`${id}-title`}
            readOnly={suggest.isPending}
            onChange={(event) =>
              setWritten((last) => ({ ...last, title: event.target.value }))
            }
            value={title}
          />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium" htmlFor={`${id}-body`}>
          Description
        </label>
        {commits.isPending && written.body === undefined ? (
          <Skeleton className="h-32" />
        ) : (
          <Textarea
            className="max-h-64 min-h-32 scroll-fade"
            id={`${id}-body`}
            readOnly={suggest.isPending}
            onChange={(event) =>
              setWritten((last) => ({ ...last, body: event.target.value }))
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" && hasModifier(event)) {
                event.preventDefault()
                submit()
              }
            }}
            value={body}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-sm font-medium" id={`${id}-base`}>
            Into
          </span>
          <Select
            onValueChange={(value) => {
              if (value) setBase(value)
            }}
            value={base}
          >
            <SelectTrigger
              aria-labelledby={`${id}-base`}
              className="max-w-56"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {bases.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            checked={draft}
            id={`${id}-draft`}
            onCheckedChange={setDraft}
          />
          <label className="text-sm" htmlFor={`${id}-draft`}>
            Draft
          </label>
        </div>
      </div>
      {uncommitted && (
        <p className="text-sm text-muted-foreground">{uncommitted}</p>
      )}
      <DialogFooter>
        <Button
          disabled={create.isPending}
          onClick={closeGitDialog}
          type="button"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          disabled={create.isPending || suggest.isPending || isLocating}
          type="submit"
        >
          {create.isPending && <Spinner />}
          {create.isPending
            ? pushesFirst
              ? "Pushing and opening…"
              : "Opening…"
            : pushesFirst
              ? `Push and create ${hostWords(status.host ?? undefined).short}`
              : `Create ${hostWords(status.host ?? undefined).short}`}
        </Button>
      </DialogFooter>
    </form>
  )
}
