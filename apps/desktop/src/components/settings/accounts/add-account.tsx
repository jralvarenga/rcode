import { Button } from "@repo/ui/components/button"
import { Plus } from "lucide-react"

import { HostTask } from "@/components/settings/accounts/host-task"
import type { CodeHost } from "@/lib/accounts/hosts"
import type { AccountTask, HostAccount } from "@/models/accounts/connection"

interface Props {
  host: CodeHost
  accounts: HostAccount[]
  task: AccountTask | undefined
  isBusy: boolean
  onSignIn: () => void
}

/** The last row of a connected host: another account, or its sign-in. */
export function AddAccount({ host, accounts, task, isBusy, onSignIn }: Props) {
  const isMissingMain = accounts.every(
    ({ hostname }) => hostname !== host.hostname
  )
  const canAdd = host.hasManyAccounts || isMissingMain

  if (task) {
    return (
      <div className="flex gap-4 py-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-dashed border-foreground/25 text-muted-foreground">
          <Plus aria-hidden="true" className="size-4" />
        </span>
        <div className="min-w-0 flex-1 pt-2.5">
          <HostTask host={host} task={task} />
        </div>
      </div>
    )
  }
  if (!canAdd) return null

  return (
    <Button
      variant="ghost"
      disabled={isBusy}
      onClick={onSignIn}
      className="-mx-2 h-auto justify-start gap-4 rounded-xl px-2 py-3 text-muted-foreground"
    >
      <span className="flex size-10 items-center justify-center rounded-full border border-dashed border-foreground/25">
        <Plus aria-hidden="true" />
      </span>
      {host.hasManyAccounts
        ? "Add another account"
        : `Sign in to ${host.hostname}`}
    </Button>
  )
}
