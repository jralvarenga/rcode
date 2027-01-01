import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { Kbd } from "@repo/ui/components/kbd"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { Switch } from "@repo/ui/components/switch"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { ArrowRight } from "lucide-react"
import { useId, useState } from "react"

import { BasePicker } from "@/components/git/base-picker"
import { BranchName } from "@/components/git/branch-name"
import { ComposeDialog } from "@/components/git/compose-dialog"
import { MessageEditor } from "@/components/git/message-editor"
import { SideGroup } from "@/components/git/side-group"
import { WriteButton } from "@/components/git/write-button"
import { useBranches } from "@/hooks/chat/use-branches"
import { useAgentWorking } from "@/hooks/git/use-agent-working"
import {
  useCreatePullRequest,
  useSuggestPullRequest,
} from "@/hooks/git/use-git-mutations"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { useMessageDraft } from "@/hooks/git/use-message-draft"
import { useSingleRun } from "@/hooks/git/use-single-run"
import { useProjectSettings } from "@/hooks/projects/use-project-settings"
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
import { takesPictures } from "@/lib/pictures/sites"
import { isMac } from "@/lib/platform"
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
  if (data) return <PullRequestForm open={open} status={data} target={target} />
  return (
    <ComposeDialog
      description="Reading the branch"
      isBusy={false}
      onClose={closeGitDialog}
      onSubmit={() => undefined}
      open={open}
      side={<Skeleton className="h-32" />}
      title="New pull request"
    >
      <div aria-hidden="true" className="flex flex-col gap-3 p-5">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-24" />
      </div>
    </ComposeDialog>
  )
}

interface FormProps extends Props {
  status: GitStatus
}

function PullRequestForm({ target, status, open }: FormProps) {
  const id = useId()
  const { chatId, checkout } = target
  const noun = pullRequestTerm(status.host ?? undefined)
  const { short } = hostWords(status.host ?? undefined)
  const create = useCreatePullRequest(target, noun)
  const suggest = useSuggestPullRequest(target, noun)
  const chatTitle = useChatStore(
    ({ chats, saved }) => chats[chatId]?.title ?? saved[chatId]?.title ?? ""
  )
  const isAgentWorking = useAgentWorking(checkout)
  const { data: branches } = useBranches(checkout, true).branches
  // The branch it opened on, so a switch meanwhile is refused, not followed.
  const [branch, setBranch] = useState(status.branch)
  const [newName, setNewName] = useState<string>()
  const prefix = useProjectSettings(target.folder).values.worktreeBranchPrefix
  const [base, setBase] = useState(status.defaultBranch ?? "main")
  const [draft, setDraft] = useState(false)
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
  const text = useMessageDraft(
    commits.data
      ? pullRequestText(commits.data, chatTitle)
      : { title: "", body: "" }
  )
  const runOnce = useSingleRun()
  const isLocating = upstream.isLoading
  const plan = planGitActions({ status, isAgentWorking })
  const { pushesFirst } = plan.pullRequest
  // The status can be a moment behind a branch this dialog just made.
  const needsBranch = plan.pullRequest.needsBranch && status.branch === branch
  const branchField =
    newName ??
    uniqueBranch(branchName(text.title, prefix), branches?.names ?? [])
  const newBranch = needsBranch ? branchField.trim() : undefined
  const head = newBranch || branch
  const uncommitted = describeUncommitted(status.files.length)
  const isBusy = create.isPending || suggest.isPending
  const bases = [
    ...new Set([
      ...(status.defaultBranch ? [status.defaultBranch] : []),
      ...(branches?.names ?? []),
    ]),
  ].filter((name) => name !== head)

  async function submit(): Promise<void> {
    if (isBusy || isLocating || !branch) return
    const { title, body } = await text.settle()
    const problem = !plan.pullRequest.isEnabled
      ? plan.pullRequest.reason
      : !title
        ? "Write a title first."
        : needsBranch && !newBranch
          ? "Name the new branch."
          : undefined
    if (problem) {
      showError(problem, `Couldn’t open the ${noun}`, { id: "git-pr" })
      return
    }
    await create
      .mutateAsync({
        title,
        body,
        base,
        draft,
        branch,
        pushesFirst,
        newBranch,
        onBranchMade: setBranch,
        upstream: upstream.data ?? null,
      })
      // A failed one shows its toast and keeps what was written.
      .then(closeGitDialog, () => undefined)
  }

  function write(): void {
    if (!head) return
    suggest.mutate({ head, base }, { onSuccess: text.replace })
  }

  const createLabel = draft ? `Create draft ${short}` : `Create ${short}`
  return (
    <ComposeDialog
      actions={
        <>
          <label
            className="mr-2 flex items-center gap-2 text-muted-foreground"
            htmlFor={`${id}-draft`}
          >
            <Switch
              checked={draft}
              disabled={create.isPending}
              id={`${id}-draft`}
              onCheckedChange={setDraft}
              size="sm"
            />
            Draft
          </label>
          <Button disabled={isBusy || isLocating} size="sm" type="submit">
            {create.isPending && <Spinner />}
            {create.isPending
              ? pushesFirst
                ? "Pushing and opening…"
                : "Opening…"
              : createLabel}
            {!create.isPending && (
              <Kbd className="bg-primary-foreground/15 text-primary-foreground">
                {isMac ? "⌘↵" : "Ctrl ↵"}
              </Kbd>
            )}
          </Button>
        </>
      }
      context={
        <>
          {head && <BranchName name={head} />}
          <ArrowRight
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <BasePicker
            base={base}
            branches={bases}
            isDisabled={isBusy}
            onChange={setBase}
          />
        </>
      }
      description={`From ${head} into ${base}`}
      isBusy={create.isPending}
      onClose={closeGitDialog}
      onSubmit={() => void runOnce(submit)}
      open={open}
      side={
        <>
          {needsBranch && (
            <SideGroup className="shrink-0" title="New branch">
              <Input
                aria-label="New branch name"
                className="h-8 font-mono md:text-xs"
                onChange={(event) => setNewName(event.target.value)}
                spellCheck={false}
                value={branchField}
              />
              <p className="text-xs text-muted-foreground">
                Your commits are on {branch}, so they go on a branch of their
                own.
              </p>
            </SideGroup>
          )}
          <SideGroup
            className="min-h-0 flex-1"
            end={
              commits.data && (
                <span className="font-mono text-xs tabular-nums">
                  {commits.data.length}
                </span>
              )
            }
            title="Commits"
          >
            {commits.isPending ? (
              <Skeleton className="h-16" />
            ) : (
              <ol className="min-h-0 scroll-fade overflow-y-auto">
                {commits.data?.map(({ subject }, index) => (
                  <li
                    className="relative flex min-w-0 gap-2.5 pb-3 before:absolute before:top-3 before:bottom-0 before:left-[3px] before:w-px before:bg-border last:pb-0 last:before:hidden"
                    // biome-ignore lint/suspicious/noArrayIndexKey: subjects repeat, and the list is only replaced whole
                    key={`${index}:${subject}`}
                  >
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-[7px] shrink-0 rounded-full border border-muted-foreground"
                    />
                    <span className="line-clamp-2 wrap-anywhere">
                      {subject}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </SideGroup>
          <div className="flex shrink-0 flex-col gap-2 text-xs text-muted-foreground empty:hidden">
            {pushesFirst && <p>Pushes to {status.remote} first.</p>}
            {uncommitted && <p>{uncommitted}</p>}
            {upstream.data && (
              <p className="wrap-anywhere">
                This repository is a fork, so it opens on {upstream.data}, for
                everyone there to see.
              </p>
            )}
          </div>
        </>
      }
      title={`New ${noun}`}
      tools={
        <WriteButton
          hasText={Boolean(text.title.trim() || text.body.trim())}
          isDisabled={create.isPending || !head}
          isWriting={suggest.isPending}
          onWrite={write}
        />
      }
    >
      <MessageEditor
        bodyPlaceholder="Say what it does and why, in Markdown."
        draft={text}
        canAddPictures={takesPictures(status.host)}
        isLoading={commits.isLoading}
        isWriting={isBusy}
        titleLabel="Title"
        titlePlaceholder="Title"
      />
    </ComposeDialog>
  )
}
