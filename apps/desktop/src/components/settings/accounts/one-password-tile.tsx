import { KeyRound } from "lucide-react"

import { Tile } from "@/components/settings/connection/tile"
import { useOnePassword } from "@/lib/secrets/one-password"

/** The 1Password account's tile. */
export function OnePasswordTile() {
  const account = useOnePassword((state) => state.account)

  return (
    <Tile
      value="1password"
      name="1Password"
      mark={<KeyRound aria-hidden="true" className="size-full" />}
      summary={
        account
          ? { tone: "ready", label: account }
          : { tone: "off", label: "Not set" }
      }
      isConnected={Boolean(account)}
    />
  )
}
