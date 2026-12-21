import {
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@repo/ui/components/dropdown-menu"
import { LoaderCircle } from "lucide-react"

import { AccountAvatar } from "@/components/account-menu/account-avatar"
import type { GithubAccount } from "@/lib/github"

interface Props {
  accounts: GithubAccount[]
  activeLogin: string | null
  switchingTo: string | null
  onSwitch: (login: string) => void
}

/**
 * Every github.com account of `gh`, with a check on the active one. Choosing
 * another runs `gh auth switch` and keeps the menu open while it does.
 */
export function AccountList({
  accounts,
  activeLogin,
  switchingTo,
  onSwitch,
}: Props) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Accounts</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={activeLogin}
        onValueChange={(login) => {
          if (login !== activeLogin) {
            onSwitch(login)
          }
        }}
      >
        {accounts.map((account) => (
          <DropdownMenuRadioItem
            key={account.login}
            value={account.login}
            label={account.login}
            disabled={switchingTo !== null}
          >
            <AccountAvatar account={account} />
            <span className="truncate">@{account.login}</span>
            {switchingTo === account.login ? (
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
