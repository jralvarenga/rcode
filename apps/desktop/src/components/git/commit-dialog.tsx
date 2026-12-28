import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { Kbd, KbdGroup } from "@repo/ui/components/kbd"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { Textarea } from "@repo/ui/components/textarea"
import { Sparkles } from "lucide-react"
import { useId, useState } from "react"

import { useBranches } from "@/hooks/chat/use-branches"
import { useAgentWorking } from "@/hooks/git/use-agent-working"
import { useCommit, useSuggestMessage } from "@/hooks/git/use-git-mutations"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import {
  describeFileStatus,
  planGitActions,
  uniqueBranch,
} from "@/lib/git/actions"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"
import { useGitProgress } from "@/lib/git/progress"
import { hasModifier, isMac } from "@/lib/platform"
import { branchName } from "@/lib/worktrees/branch-name"

interface Props {
  target: GitTarget
  open: boolean
}

/**
 * Commits the files the person ticks, all of them at first. Without a message,
 * the chat's model writes one, now to look at it or while it commits. On the
 * default branch it offers a new branch first, and only commits there when
 * that's what was picked.
 */
export function CommitDialog({ target, open }: Props) {
  const commit = useCommit(target)
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !commit.isPending) closeGitDialog()
      }}
      open={open}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-lg">
        <CommitForm commit={commit} target={target} />
      </DialogContent>
    </Dialog>
  )
}

interface FormProps {
  target: GitTarget
  commit: ReturnType<typeof useCommit>
}

function CommitForm({ target, commit }: FormProps) {
  const id = useId()
  const { chatId, checkout } = target
  const title = useChatStore(
    ({ chats, saved }) => chats[chatId]?.title ?? saved[chatId]?.title
  )
  const prefix = usePreferences((state) => state.worktreeBranchPrefix)
  const status = useGitStatus(checkout, true)
  const { data: branches } = useBranches(checkout, true).branches
  const isAgentWorking = useAgentWorking(checkout)
  const suggest = useSuggestMessage(target)
  const progress = useGitProgress((state) => state[checkout])
  const [message, setMessage] = useState("")
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
  const [place, setPlace] = useState<"new" | "current">("new")
  const [newName, setNewName] = useState<string>()

  const data = status.data
  if (!data) {
    return (
      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-20" />
        <Skeleton className="h-32" />
      </div>
    )
  }

  const { branch, defaultBranch, files, operation } = data
  const isOnDefault = branch !== null && branch === defaultBranch
  const suggested = uniqueBranch(
    branchName(title ?? "", prefix),
    branches?.names ?? []
  )
  const name = (newName ?? suggested).trim()
  const makesBranch = isOnDefault && place === "new"
  // During a merge git commits every file or none.
  const takesAll = operation !== null && operation !== "rebase"
  const chosen = takesAll
    ? files
    : files.filter(({ path }) => !excluded.has(path))
  const plan = planGitActions({ status: data, isAgentWorking })
  const destination = makesBranch ? name : (branch ?? "")

  function toggle(path: string, isChosen: boolean): void {
    setExcluded((last) => {
      const next = new Set(last)
      if (isChosen) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function submit(andPush: boolean): void {
    if (commit.isPending || suggest.isPending || !branch) return
    const problem = !plan.commit.isEnabled
      ? plan.commit.reason
      : chosen.length === 0
        ? "Choose at least one file."
        : makesBranch && !name
          ? "Name the new branch."
          : undefined
    if (problem) {
      showError(problem, "Couldn’t commit", { id: "git-commit" })
      return
    }
    commit.mutate(
      {
        message,
        paths: chosen.map(({ path }) => path),
        branch,
        newBranch: makesBranch ? name : undefined,
        andPush,
      },
      { onSuccess: closeGitDialog }
    )
  }

  function write(): void {
    if (!branch || chosen.length === 0) return
    suggest.mutate(
      {
        branch: destination || branch,
        paths: chosen.map(({ path }) => path),
      },
      { onSuccess: setMessage }
    )
  }

  const isBusy = commit.isPending || suggest.isPending
  const allChosen = chosen.length === files.length
  const pushLabel =
    isOnDefault && !makesBranch
      ? `Commit and push to ${destination}`
      : "Commit and push"

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        submit(false)
      }}
    >
      <DialogHeader>
        <DialogTitle>Commit changes</DialogTitle>
        <DialogDescription>
          {isOnDefault
            ? `${branch} is the default branch.`
            : branch
              ? `On ${branch}.`
              : "This checkout isn’t on a branch."}
        </DialogDescription>
      </DialogHeader>
      {isOnDefault && (
        <RadioGroup
          aria-label="Where to commit"
          className="gap-2"
          onValueChange={(value) => setPlace(value as "new" | "current")}
          value={place}
        >
          <div className="flex items-center gap-2">
            <RadioGroupItem id={`${id}-new`} value="new" />
            <label className="shrink-0" htmlFor={`${id}-new`}>
              New branch
            </label>
            <Input
              aria-label="New branch name"
              className="h-8 min-w-0 flex-1 font-mono text-xs"
              disabled={!makesBranch}
              onChange={(event) => setNewName(event.target.value)}
              spellCheck={false}
              value={newName ?? suggested}
            />
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem id={`${id}-current`} value="current" />
            <label htmlFor={`${id}-current`}>Commit to {branch}</label>
          </div>
        </RadioGroup>
      )}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium" htmlFor={`${id}-message`}>
            Message
          </label>
          <Button
            disabled={isBusy || chosen.length === 0}
            onClick={write}
            size="sm"
            type="button"
            variant="ghost"
          >
            {suggest.isPending ? <Spinner /> : <Sparkles aria-hidden="true" />}
            {suggest.isPending ? "Writing…" : "Write it for me"}
          </Button>
        </div>
        <Textarea
          autoFocus
          className="max-h-40 min-h-20 scroll-fade"
          id={`${id}-message`}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && hasModifier(event)) {
              event.preventDefault()
              submit(false)
            }
          }}
          placeholder="Leave it empty to have it written for you"
          readOnly={suggest.isPending}
          value={message}
        />
      </div>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="sr-only">Files to commit</legend>
        <div className="flex items-center gap-2 text-sm">
          <Checkbox
            aria-label="All files"
            checked={
              allChosen ? true : chosen.length > 0 ? "indeterminate" : false
            }
            disabled={takesAll}
            onCheckedChange={(isChecked) =>
              setExcluded(
                isChecked === true
                  ? new Set()
                  : new Set(files.map(({ path }) => path))
              )
            }
          />
          <span className="font-medium">
            {chosen.length} of {files.length}{" "}
            {files.length === 1 ? "file" : "files"}
          </span>
          {takesAll && (
            <span className="text-xs text-muted-foreground">
              Git commits every file while it finishes a {operation}.
            </span>
          )}
        </div>
        <div className="rounded-lg border">
          <ul className="max-h-56 scroll-fade overflow-y-auto py-1">
            {files.map((file, index) => {
              const words = describeFileStatus(file.status)
              const isChosen = takesAll || !excluded.has(file.path)
              const label = file.previousPath
                ? `${file.previousPath} → ${file.path}`
                : file.path
              return (
                <li key={file.path}>
                  <label
                    className="flex min-w-0 items-center gap-2 px-2 py-1 text-sm hover:bg-muted/50"
                    htmlFor={`${id}-file-${index}`}
                  >
                    <Checkbox
                      checked={isChosen}
                      id={`${id}-file-${index}`}
                      disabled={takesAll}
                      onCheckedChange={(next) =>
                        toggle(file.path, next === true)
                      }
                    />
                    <span
                      className="w-3 shrink-0 text-center font-mono text-xs text-muted-foreground"
                      title={words.label}
                    >
                      {words.letter}
                      <span className="sr-only"> {words.label}</span>
                    </span>
                    <span
                      className="min-w-0 truncate font-mono text-xs"
                      title={label}
                    >
                      {label}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
        </div>
      </fieldset>
      <DialogFooter>
        <Button
          disabled={commit.isPending}
          onClick={closeGitDialog}
          type="button"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          disabled={isBusy || !data.hasRemote}
          onClick={() => submit(true)}
          type="button"
          variant="outline"
        >
          {pushLabel}
        </Button>
        <Button disabled={isBusy} type="submit">
          {commit.isPending ? <Spinner /> : null}
          {commit.isPending ? (progress ?? "Committing…") : "Commit"}
          {!commit.isPending && (
            <KbdGroup className="ml-1">
              <Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd>
              <Kbd>↵</Kbd>
            </KbdGroup>
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}
