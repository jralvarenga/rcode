import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import {
  ChevronDown,
  GitBranch,
  GitBranchPlus,
  GitPullRequest,
  X,
} from "lucide-react"
import { type FormEvent, useId, useMemo, useState } from "react"

import { BranchPicker } from "@/components/chat/branch-picker"
import { CheckoutMenu } from "@/components/worktrees/checkout-menu"
import { useBranches } from "@/hooks/chat/use-branches"
import { usePreferences } from "@/lib/chat/preferences"
import { branchName } from "@/lib/worktrees/branch-name"
import { createWorktree } from "@/lib/worktrees/commands"
import { DEFAULT_LOCATION } from "@/lib/worktrees/location"
import { setUpWorktree } from "@/lib/worktrees/prepare"
import type { OpenPullRequest } from "@/models/worktree"

interface Props {
  folder: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Gets the path of the worktree that was made. */
  onCreated: (path: string) => void
}

/** What the worktree has checked out first. */
type Start =
  | { kind: "new"; branch?: string }
  | { kind: "branch"; name: string }
  | { kind: "pullRequest"; pullRequest: OpenPullRequest }

/** Makes a worktree without starting a chat. It has a name of its own. */
export function NewWorktreeDialog({
  folder,
  open,
  onOpenChange,
  onCreated,
}: Props) {
  const id = useId()
  const [name, setName] = useState("")
  const [start, setStart] = useState<Start>({ kind: "new" })
  const [chosenBase, setChosenBase] = useState<string>()
  const { worktreesFolder: location, worktreeBranchPrefix: prefix } =
    usePreferences()
  const { data } = useBranches(folder, open).branches
  const base = chosenBase ?? data?.main ?? data?.current ?? undefined
  // A name without letters git can use gets a random one, so it's kept.
  const slug = useMemo(() => (name.trim() ? branchName(name, "") : ""), [name])
  const isNew = start.kind === "new"
  const branch = isNew
    ? (start.branch ?? (slug && `${prefix.trim()}${slug}`))
    : start.kind === "branch"
      ? start.name
      : `#${start.pullRequest.number} ${start.pullRequest.title}`

  const create = useMutation({
    mutationFn: async () => {
      const made = await createWorktree({
        folder,
        name: slug,
        ...(start.kind === "pullRequest"
          ? { pullRequest: start.pullRequest.number }
          : { branch, base, isUnique: isNew }),
      })
      onCreated(made.path)
      return setUpWorktree(folder, made.folder)
    },
    onSuccess: (problem) => {
      if (!problem) close()
    },
  })

  /** Starts it on something, and names it after that until it has a name. */
  function choose(next: Start, title: string): void {
    setStart(next)
    setName((name) => name.trim() || branchName(title, ""))
  }

  function close(): void {
    setName("")
    setStart({ kind: "new" })
    setChosenBase(undefined)
    create.reset()
    onOpenChange(false)
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (slug && !create.isPending) create.mutate()
  }

  return (
    <Dialog
      dismissible={!create.isPending}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      open={open}
    >
      <DialogContent initialFocus={`#${CSS.escape(id)}`}>
        <form className="flex min-w-0 flex-col gap-5" onSubmit={submit}>
          <header className="flex flex-col gap-1.5">
            <DialogTitle>New worktree</DialogTitle>
            <DialogDescription>
              A separate folder to work in. You can switch it between branches
              and pull requests at any time.
            </DialogDescription>
          </header>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor={id}>
              Name
            </label>
            <Input
              autoComplete="off"
              id={id}
              onChange={(event) => setName(event.target.value)}
              placeholder="Billing"
              spellCheck={false}
              value={name}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm font-medium">Starts on</p>
            <div className="flex min-w-0 items-center gap-1">
              <CheckoutMenu
                folder={folder}
                onBranch={(name) => choose({ kind: "branch", name }, name)}
                onCreate={(branch) => choose({ kind: "new", branch }, branch)}
                onPullRequest={(pullRequest) =>
                  choose(
                    { kind: "pullRequest", pullRequest },
                    pullRequest.headRefName
                  )
                }
                trigger={
                  <Button
                    className="min-w-0 flex-1 justify-start font-normal"
                    type="button"
                    variant="outline"
                  />
                }
              >
                {start.kind === "pullRequest" ? (
                  <GitPullRequest className="text-muted-foreground" />
                ) : isNew ? (
                  <GitBranchPlus className="text-muted-foreground" />
                ) : (
                  <GitBranch className="text-muted-foreground" />
                )}
                <span
                  className={cn(
                    "truncate",
                    branch && start.kind !== "pullRequest" && "font-mono"
                  )}
                >
                  {branch || "A new branch"}
                </span>
                <ChevronDown className="ml-auto text-muted-foreground" />
              </CheckoutMenu>
              {(!isNew || start.branch) && (
                <Button
                  aria-label="Start on a new branch instead"
                  onClick={() => setStart({ kind: "new" })}
                  size="icon"
                  title="Start on a new branch instead"
                  type="button"
                  variant="ghost"
                >
                  <X />
                </Button>
              )}
            </div>
            {isNew && (
              <div className="flex h-6 min-w-0 items-center gap-1 text-sm text-muted-foreground">
                New branch from
                <BranchPicker
                  branches={data?.names ?? []}
                  onChange={setChosenBase}
                  triggerClassName="h-6 min-w-0 gap-1 px-2 text-xs font-normal"
                  value={base ?? "the current commit"}
                />
              </div>
            )}
          </div>
          <p className="text-xs wrap-anywhere text-muted-foreground">
            Saved in {location || DEFAULT_LOCATION}. You can change that in
            Settings → Worktrees.
          </p>
          {create.error && (
            <p className="text-sm wrap-anywhere text-destructive" role="alert">
              {create.error.message}
            </p>
          )}
          {create.data && (
            <p className="text-sm text-warning" role="alert">
              The worktree is ready, but a script of this project failed in it.
              Run it again from a chat there.
            </p>
          )}
          <footer className="flex justify-end gap-2">
            {create.data ? (
              <Button onClick={close} type="button">
                Done
              </Button>
            ) : (
              <>
                <Button
                  disabled={create.isPending}
                  onClick={close}
                  type="button"
                  variant="outline"
                >
                  Cancel
                </Button>
                <Button disabled={!slug || create.isPending} type="submit">
                  {create.isPending ? "Creating…" : "Create worktree"}
                </Button>
              </>
            )}
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
