import { AccountAvatar } from "@/components/account-menu/account-avatar"
import type { HostAccount } from "@/models/accounts/connection"

interface Props {
  account: HostAccount
}

/**
 * Displays the active `gh` account at the top of the account menu.
 */
export function AccountHeader({ account }: Props) {
  return (
    <div className="flex items-center gap-2.5 px-2.5 py-2">
      <AccountAvatar
        account={account}
        size="default"
        className="ring-1 ring-border"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm leading-tight font-medium">
          {account.name ?? account.login}
        </span>
        <span className="truncate font-mono text-xs leading-tight text-muted-foreground">
          @{account.login}
        </span>
      </span>
    </div>
  )
}
