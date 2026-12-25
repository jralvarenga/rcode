import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { useMutation } from "@tanstack/react-query"
import { type FormEvent, useId, useState } from "react"

import { BranchPicker } from "@/components/chat/branch-picker"
import { useBranches } from "@/hooks/chat/use-branches"
import { normalizeBranchName } from "@/lib/chat/branches"
import { usePreferences } from "@/lib/chat/preferences"
import { createWorktree } from "@/lib/worktrees/commands"
import { DEFAULT_LOCATION } from "@/lib/worktrees/location"
import { setUpWorktree } from "@/lib/worktrees/prepare"

interface Props {
  folder: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Makes a worktree without starting a chat, on a new or an existing branch. */
export function NewWorktreeDialog({ folder, open, onOpenChange }: Props) {
  const id = useId()
  const [name, setName] = useState("")
  const [chosenBase, setChosenBase] = useState<string>()
  const location = usePreferences((state) => state.worktreesFolder)
  const { data } = useBranches(folder, open).branches
  const branch = normalizeBranchName(name)
  const exists = data?.names.includes(branch) ?? false
  const base = chosenBase ?? data?.main ?? data?.current ?? undefined

  const create = useMutation({
    mutationFn: async () => {
      const made = await createWorktree({ folder, branch, base })
      return setUpWorktree(folder, made.folder)
    },
    onSuccess: (problem) => {
      if (!problem) close()
    },
  })

  function close(): void {
    setName("")
    setChosenBase(undefined)
    create.reset()
    onOpenChange(false)
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (branch && !create.isPending) create.mutate()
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
              Another checkout of this repository, with a branch of its own.
            </DialogDescription>
          </header>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor={id}>
              Branch
            </label>
            <Input
              autoComplete="off"
              className="font-mono"
              id={id}
              onChange={(event) => setName(event.target.value)}
              placeholder="feat/new-branch"
              spellCheck={false}
              value={name}
            />
            <div className="flex h-6 min-w-0 items-center gap-1 text-sm text-muted-foreground">
              {exists ? (
                "Opens the branch you already have."
              ) : (
                <>
                  Starts from
                  <BranchPicker
                    branches={data?.names ?? []}
                    onChange={setChosenBase}
                    triggerClassName="h-6 min-w-0 gap-1 px-2 text-xs font-normal"
                    value={base ?? "the current commit"}
                  />
                </>
              )}
            </div>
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
                <Button disabled={!branch || create.isPending} type="submit">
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
