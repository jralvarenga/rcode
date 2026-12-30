import { Button } from "@repo/ui/components/button"
import { Check, LoaderCircle } from "lucide-react"
import { useRef, useState } from "react"

import { AccountAvatar } from "@/components/account-menu/account-avatar"
import { ErrorDetails } from "@/components/error-details"
import { AccountActions } from "@/components/settings/accounts/account-actions"
import { SignOutConfirm } from "@/components/settings/accounts/sign-out-confirm"
import {
  useSignOutAccount,
  useSwitchAccount,
} from "@/hooks/accounts/use-host-status"
import { accountTitle, type CodeHost } from "@/lib/accounts/hosts"
import type { HostAccount } from "@/models/accounts/connection"

interface Props {
  host: CodeHost
  account: HostAccount
  /** Whether there are other accounts the CLI could use instead. */
  canSwitch: boolean
  /** Whether the host is signing in or changing another account. */
  isBusy: boolean
  onSignIn: () => void
}

/** A signed-in account: who it is, and whether the CLI uses it. */
export function AccountRow({
  host,
  account,
  canSwitch,
  isBusy,
  onSignIn,
}: Props) {
  const [isConfirming, setIsConfirming] = useState(false)
  const rowRef = useRef<HTMLLIElement>(null)
  const switching = useSwitchAccount(host.id)
  const signingOut = useSignOutAccount(host.id)
  const title = accountTitle(account)
  const isDisabled = isBusy || switching.isPending || signingOut.isPending
  const canSignIn = account.hostname === host.hostname
  const handle = account.name && account.login ? `@${account.login}` : null
  const subtitle = [handle, account.hostname].filter(
    (part) => part && part !== title
  )

  /** Closes the question and keeps the keyboard on this row. */
  function stopConfirming(): void {
    setIsConfirming(false)
    rowRef.current?.focus()
  }

  return (
    <li
      ref={rowRef}
      tabIndex={-1}
      className="flex min-h-16 items-center gap-4 rounded-lg py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <AccountAvatar account={account} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm leading-6 font-medium">{title}</p>
        {isConfirming ? (
          <p className="text-muted-foreground">
            Sign {host.cli} out of this account on this Mac?
          </p>
        ) : account.error ? (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            Needs attention
            <ErrorDetails
              message={account.error}
              title={`${host.name}: ${title}`}
            />
          </p>
        ) : (
          <p className="truncate text-muted-foreground">
            {subtitle.join(" · ")}
          </p>
        )}
      </div>
      {isConfirming ? (
        <SignOutConfirm
          isPending={signingOut.isPending}
          isDisabled={isDisabled}
          onCancel={stopConfirming}
          onConfirm={() => {
            signingOut.mutate(account.key, { onError: stopConfirming })
          }}
        />
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          {account.error && canSignIn ? (
            <Button size="sm" disabled={isDisabled} onClick={onSignIn}>
              Sign in again
            </Button>
          ) : canSwitch && account.active ? (
            <span className="flex h-8 items-center gap-1.5 px-2.5 font-medium">
              <Check aria-hidden="true" className="size-4" />
              In use
            </span>
          ) : canSwitch ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={`Use ${title}`}
              disabled={isDisabled}
              onClick={() => {
                switching.mutate(account.key, {
                  onSettled: () => rowRef.current?.focus(),
                })
              }}
            >
              {switching.isPending ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="motion-safe:animate-spin"
                />
              ) : null}
              Use
            </Button>
          ) : null}
          <AccountActions
            title={title}
            isDisabled={isDisabled}
            onSignIn={canSignIn && !account.error ? onSignIn : null}
            onSignOut={host.canSignOut ? () => setIsConfirming(true) : null}
          />
        </div>
      )}
    </li>
  )
}
