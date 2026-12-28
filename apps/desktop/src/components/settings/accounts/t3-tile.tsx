import { Smartphone } from "lucide-react"

import { Tile } from "@/components/settings/connection/tile"
import { useConnectStatus } from "@/hooks/remote/use-connect"
import {
  type ConnectionSummary,
  unreadableSummary,
} from "@/lib/connection-summary"
import type { ConnectStatus } from "@/models/remote"

/** The T3 account's tile. T3's own logo isn't free to use. */
export function T3Tile() {
  const { data: status, isError } = useConnectStatus()

  return (
    <Tile
      value="t3"
      name="T3"
      mark={<Smartphone aria-hidden="true" className="size-full p-0.5" />}
      summary={status ? summarize(status) : isError ? unreadableSummary : null}
      isConnected={Boolean(status?.account)}
    />
  )
}

function summarize({ account, phase }: ConnectStatus): ConnectionSummary {
  if (phase.kind === "signingIn") return { tone: "busy", label: "Signing in" }
  if (phase.kind === "stopped" && phase.needsSignIn) {
    return { tone: "attention", label: "Check account" }
  }
  return account
    ? { tone: "ready", label: "Signed in" }
    : { tone: "off", label: "Signed out" }
}
