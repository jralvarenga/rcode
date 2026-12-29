import { Button } from "@repo/ui/components/button"
import { Kbd } from "@repo/ui/components/kbd"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { useState } from "react"

import { BranchChoice, type CommitPlace } from "@/components/git/branch-choice"
import { BranchName } from "@/components/git/branch-name"
import { ComposeDialog } from "@/components/git/compose-dialog"
import { FileList } from "@/components/git/file-list"
import { MessageEditor } from "@/components/git/message-editor"
import { WriteButton } from "@/components/git/write-button"
import { useBranches } from "@/hooks/chat/use-branches"
import { useAgentWorking } from "@/hooks/git/use-agent-working"
import { useCommit, useSuggestMessage } from "@/hooks/git/use-git-mutations"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { useMessageDraft } from "@/hooks/git/use-message-draft"
import { useSingleRun } from "@/hooks/git/use-single-run"
import { useProjectSettings } from "@/hooks/projects/use-project-settings"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { planGitActions, uniqueBranch } from "@/lib/git/actions"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"
import { joinMessage, splitMessage } from "@/lib/git/message"
import { useGitProgress } from "@/lib/git/progress"
import { isMac } from "@/lib/platform"
import { branchName } from "@/lib/worktrees/branch-name"

interface Props {
  target: GitTarget
  open: boolean
}

const EMPTY = { title: "", body: "" }

/**
 * Commits the files the person ticks, all of them at first. Without a message,
 * the chat's model writes one, now to look at it or while it commits. On the
 * default branch it offers a new branch first, and only commits there when
 * that's what was picked.
 */
export function CommitDialog({ target, open }: Props) {
  const { chatId, checkout } = target
  const commit = useCommit(target)
  const suggest = useSuggestMessage(target)
  const { data } = useGitStatus(checkout, true)
  const { data: branches } = useBranches(checkout, true).branches
  const isAgentWorking = useAgentWorking(checkout)
  const chatTitle = useChatStore(
    ({ chats, saved }) => chats[chatId]?.title ?? saved[chatId]?.title ?? ""
  )
  const prefix = useProjectSettings(target.folder).values.worktreeBranchPrefix
  const progress = useGitProgress((state) => state[checkout])
  const draft = useMessageDraft(EMPTY)
  const runOnce = useSingleRun()
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
  const [place, setPlace] = useState<CommitPlace>("new")
  const [newName, setNewName] = useState<string>()

  const branch = data?.branch ?? undefined
  const files = data?.files ?? []
  const operation = data?.operation ?? null
  const isOnDefault = branch !== undefined && branch === data?.defaultBranch
  const makesBranch = isOnDefault && place === "new"
  const branchField =
    newName ??
    uniqueBranch(
      branchName(draft.title.trim() || chatTitle, prefix),
      branches?.names ?? []
    )
  const name = branchField.trim()
  // During a merge git commits every file or none.
  const takesAll = operation !== null && operation !== "rebase"
  const paths = files
    .map(({ path }) => path)
    .filter((path) => takesAll || !excluded.has(path))
  const isBusy = commit.isPending || suggest.isPending
  const hasText = Boolean(draft.title.trim() || draft.body.trim())

  async function submit(andPush: boolean): Promise<void> {
    if (isBusy || !data || !branch) return
    const plan = planGitActions({ status: data, isAgentWorking })
    const text = await draft.settle()
    const problem = !plan.commit.isEnabled
      ? plan.commit.reason
      : paths.length === 0
        ? "Choose at least one file."
        : makesBranch && !name
          ? "Name the new branch."
          : text.body && !text.title
            ? "Write the first line too, or leave both empty."
            : undefined
    if (problem) {
      showError(problem, "Couldn’t commit", { id: "git-commit" })
      return
    }
    await commit
      .mutateAsync({
        message: joinMessage(text),
        paths,
        branch,
        newBranch: makesBranch ? name : undefined,
        andPush,
      })
      // A failed one shows its toast and keeps what was written.
      .then(closeGitDialog, () => undefined)
  }

  function write(): void {
    if (!branch) return
    suggest.mutate(
      { branch: (makesBranch && name) || branch, paths },
      { onSuccess: (message) => draft.replace(splitMessage(message)) }
    )
  }

  return (
    <ComposeDialog
      actions={
        <>
          {data?.hasRemote && (
            <Button
              disabled={isBusy}
              onClick={() => void runOnce(() => submit(true))}
              size="sm"
              type="button"
              variant="outline"
            >
              {isOnDefault && !makesBranch
                ? `Commit and push to ${branch}`
                : "Commit and push"}
            </Button>
          )}
          <Button disabled={isBusy || !data} size="sm" type="submit">
            {commit.isPending && <Spinner />}
            {commit.isPending ? (progress ?? "Committing…") : "Commit"}
            {!commit.isPending && (
              <Kbd className="bg-primary-foreground/15 text-primary-foreground">
                {isMac ? "⌘↵" : "Ctrl ↵"}
              </Kbd>
            )}
          </Button>
        </>
      }
      context={
        branch && <BranchName name={makesBranch ? name || branch : branch} />
      }
      description="Write the message and choose the files."
      isBusy={commit.isPending}
      onClose={closeGitDialog}
      onSubmit={() => void runOnce(() => submit(false))}
      open={open}
      side={
        data ? (
          <>
            {isOnDefault && (
              <BranchChoice
                branch={branch}
                name={branchField}
                onNameChange={setNewName}
                onPlaceChange={setPlace}
                place={place}
              />
            )}
            <FileList
              excluded={excluded}
              files={files}
              lockedReason={
                takesAll
                  ? `Git commits every file while it finishes a ${operation === "cherryPick" ? "cherry-pick" : operation}.`
                  : undefined
              }
              onChange={setExcluded}
            />
          </>
        ) : (
          <Skeleton className="h-32" />
        )
      }
      title="Commit"
      tools={
        <WriteButton
          hasText={hasText}
          isDisabled={commit.isPending || paths.length === 0}
          isWriting={suggest.isPending}
          onWrite={write}
        />
      }
    >
      <MessageEditor
        bodyPlaceholder="Say more in Markdown, or leave it all empty and it’s written for you."
        countsTitle
        draft={draft}
        isPlain
        isWriting={suggest.isPending || commit.isPending}
        titleLabel="First line of the message"
        titlePlaceholder="What changed?"
      />
    </ComposeDialog>
  )
}
