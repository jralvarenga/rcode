import {
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@repo/ui/components/dropdown-menu"
import { LoaderCircle } from "lucide-react"

import { AccountAvatar } from "@/components/account-menu/account-avatar"
import type { HostAccount } from "@/models/accounts/connection"

interface Props {
  accounts: HostAccount[]
  activeKey: string | null
  switchingTo: string | null
  onSwitch: (key: string) => void
}

/**
 * Every github.com account of `gh`, with a check on the active one. Choosing
 * another runs `gh auth switch` and keeps the menu open while it does.
 */
export function AccountList({
  accounts,
  activeKey,
  switchingTo,
  onSwitch,
}: Props) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Accounts</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={activeKey}
        onValueChange={(key) => {
          if (key !== activeKey) {
            onSwitch(key)
          }
        }}
      >
        {accounts.map((account) => (
          <DropdownMenuRadioItem
            key={account.key}
            value={account.key}
            label={account.login ?? account.key}
            disabled={switchingTo !== null}
          >
            <AccountAvatar account={account} />
            <span className="truncate">@{account.login}</span>
            {switchingTo === account.key ? (
              <span className="absolute right-2 flex items-center">
                <LoaderCircle className="animate-spin text-muted-foreground motion-reduce:animate-none" />
                <span className="sr-only">Switching account</span>
              </span>
            ) : null}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  )
}
