import { Button } from "@repo/ui/components/button"

import { HostIcon } from "@/components/host-icon"
import { publishHosts } from "@/lib/accounts/hosts"
import type {
  AccountId,
  HostAccount,
  HostId,
} from "@/models/accounts/connection"

interface Props {
  /** The account each host is signed in to, if any. */
  accounts: ReadonlyMap<AccountId, HostAccount | undefined>
  selected: HostId | undefined
  isReading: boolean
  onPick: (host: HostId) => void
  /** Opens the settings where the others are connected. */
  onConnect: () => void
}

/** Every host rcode publishes to, side by side. One without an account goes to connect it. */
export function HostTiles({
  accounts,
  selected,
  isReading,
  onPick,
  onConnect,
}: Props) {
  return (
    <fieldset aria-label="Host" className="grid grid-cols-3 gap-1.5">
      {publishHosts.map(({ id, name }) => {
        const account = accounts.get(id)
        return (
          <Button
            aria-label={account ? name : `Connect ${name}`}
            aria-pressed={account ? id === selected : undefined}
            className="group/host h-auto min-w-0 flex-col gap-0 rounded-xl px-1 py-2.5 font-normal text-muted-foreground aria-pressed:bg-foreground/8 aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-foreground/15"
            key={id}
            onClick={() => (account ? onPick(id) : onConnect())}
            type="button"
            variant="ghost"
          >
            <HostIcon
              className={
                account
                  ? "mb-1.5 size-5"
                  : "mb-1.5 size-5 opacity-45 grayscale transition-opacity group-hover/host:opacity-100"
              }
              host={id}
            />
            <span className="max-w-full truncate">{name}</span>
            <span className="max-w-full truncate text-xs leading-4 text-muted-foreground">
              {account
                ? account.login || "Connected"
                : isReading
                  ? "…"
                  : "Connect"}
            </span>
          </Button>
        )
      })}
    </fieldset>
  )
}
