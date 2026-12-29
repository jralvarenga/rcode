import { Switch } from "@repo/ui/components/switch"

import { OnePasswordLogo } from "@/components/one-password-logo"
import { useSettings } from "@/hooks/use-settings"
import { showError, showWarning } from "@/lib/errors"
import {
  type OnePasswordAccount,
  offerAccount,
} from "@/lib/secrets/one-password"

interface Props {
  account: OnePasswordAccount
  /** Where it signs in, or why it can't be used. */
  detail: string
  isOn: boolean
  /** The MCP servers that read a key with it. */
  servers: readonly string[]
  /** The issue trackers that do. */
  trackers: readonly string[]
}

/** A 1Password account, and whether keys can be picked from it. */
export function OnePasswordRow({
  account,
  detail,
  isOn,
  servers,
  trackers,
}: Props) {
  const { open } = useSettings()
  const { label } = account
  const users = [...servers, ...trackers]

  /** One that something needs stays on, or its key could never be edited. */
  function change(next: boolean): void {
    if (next || !users.length) {
      offerAccount(account, next)
      return
    }
    const id = `1password:${account.id}`
    const title = "This account is in use"
    const message = `${users.join(", ")} ${users.length === 1 ? "reads its key" : "read their keys"} from it. Change that first.`
    if (!servers.length) {
      showError(message, title, { id })
      return
    }
    showWarning(title, message, {
      id,
      action: { label: "MCP servers", onAction: () => open("mcp") },
    })
  }

  return (
    <li className="flex min-h-16 items-center gap-4 py-3">
      <span
        aria-hidden="true"
        className="flex size-10 shrink-0 items-center justify-center rounded-full border bg-muted/60"
      >
        <OnePasswordLogo className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm leading-6 font-medium">{label}</p>
        <p className="truncate text-muted-foreground">
          {[detail, users.length ? `Used by ${users.join(", ")}` : ""]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <Switch
        aria-label={`Use keys from ${label}`}
        checked={isOn}
        onCheckedChange={change}
      />
    </li>
  )
}
