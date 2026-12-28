import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { Laptop, Smartphone } from "lucide-react"

import { ConnectSignIn } from "@/components/settings/remote/connect-sign-in"
import {
  type ConnectSignIn as SignInWay,
  useConnectStatus,
  useSignOutConnect,
  useTurnOffConnect,
  useTurnOnConnect,
} from "@/hooks/remote/use-connect"
import { openLink } from "@/lib/external"
import { useHost } from "@/lib/host/host"
import type { ConnectPhase, ConnectStatus } from "@/models/remote"

/** Reaches this computer from the T3 Code apps of a T3 account (FR-RM-1). */
export function ConnectPanel() {
  const { data: status, isError } = useConnectStatus()
  // Its toast says why, and the rest of the page works.
  if (isError) return null

  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">T3 Connect</h3>
        <p className="text-muted-foreground">
          Use rcode from anywhere in the T3 Code apps signed in to your T3
          account, without pairing them. They can read chats, run agents and use
          terminals. What they send goes through T3’s service and a Cloudflare
          tunnel.
        </p>
      </header>
      {status ? (
        <ConnectState status={status} />
      ) : (
        <Skeleton className="h-16 rounded-xl" />
      )}
    </section>
  )
}

interface StateProps {
  status: ConnectStatus
}

function ConnectState({ status }: StateProps) {
  const { account, apps, isOn, phase } = status
  const turnOn = useTurnOnConnect()
  const turnOff = useTurnOffConnect()
  const signOut = useSignOutConnect()
  // The browser would come back to the computer it runs on.
  const isElsewhere = useHost((state) => Boolean(state.computer))
  const isBusy = turnOn.isPending || turnOff.isPending || signOut.isPending

  function start(how: SignInWay): void {
    turnOn.mutate(how, {
      onSuccess: ({ phase }) => {
        if (phase.kind === "signingIn" && !phase.code) openLink(phase.url)
      },
    })
  }

  if (phase.kind === "signingIn") {
    return (
      <ConnectSignIn
        code={phase.code}
        isBusy={isBusy}
        onUseCode={() => start("code")}
        url={phase.url}
      />
    )
  }

  const { title, detail } = describe(phase, account)
  const isStopped = phase.kind === "stopped"
  const canStart = isStopped || !isOn
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <div className="min-w-0 flex-1 basis-52" role="status">
          <p className="flex items-center gap-2 font-medium">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full bg-muted-foreground",
                phase.kind === "online" && "bg-success",
                (isStopped || phase.kind === "retrying") && "bg-warning"
              )}
            />
            {title}
          </p>
          {detail && (
            <p className="text-xs wrap-anywhere text-muted-foreground">
              {detail}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          {account && !isOn && (
            <Button
              disabled={isBusy}
              onClick={() => signOut.mutate()}
              size="sm"
              variant="ghost"
            >
              {signOut.isPending && <Spinner />}
              Sign out
            </Button>
          )}
          {isOn && (
            <Button
              disabled={isBusy}
              onClick={() => turnOff.mutate()}
              size="sm"
              variant="ghost"
            >
              {turnOff.isPending && <Spinner />}
              Turn off
            </Button>
          )}
          {canStart && (
            <Button
              disabled={isBusy}
              onClick={() => start(isElsewhere ? "code" : "browser")}
              size="sm"
              variant={isOn ? "outline" : "default"}
            >
              {turnOn.isPending && <Spinner />}
              {startLabel(phase, account)}
            </Button>
          )}
        </div>
      </div>
      {apps.length > 0 && (
        <ul
          aria-label="Apps connected with T3 Connect"
          className="divide-y border-t"
        >
          {apps.map((app, position) => {
            const isPhone =
              app.deviceType === "mobile" || app.deviceType === "tablet"
            const Icon = isPhone ? Smartphone : Laptop
            return (
              <li
                className="flex items-center gap-3 px-4 py-2.5"
                // biome-ignore lint/suspicious/noArrayIndexKey: two phones can have the same name, and rows keep nothing.
                key={position}
              >
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate">{app.label}</span>
                <span className="text-xs text-muted-foreground">
                  {[app.os, app.isConnected ? undefined : "Not connected now"]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {app.isConnected && (
                  <span className="text-xs text-success">Connected</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function startLabel(phase: ConnectPhase, account: string | null): string {
  if (phase.kind === "stopped") {
    return phase.needsSignIn ? "Sign in again" : "Try again"
  }
  return account ? "Turn on" : "Sign in and turn on"
}

/** What a phase says, and whose account it's in. */
function describe(
  phase: ConnectPhase,
  account: string | null
): { title: string; detail?: string } {
  const signedIn = account ? `Signed in as ${account}` : undefined
  switch (phase.kind) {
    case "online":
      return { title: "On", detail: signedIn }
    case "settingUp":
      return {
        title: "Setting up…",
        detail: "The first time, rcode downloads Cloudflare’s tunnel program.",
      }
    case "connecting":
      return { title: "Connecting…", detail: signedIn }
    case "retrying":
      return { title: "Trying again…", detail: phase.reason }
    case "stopped":
      return { title: "Needs your attention", detail: phase.reason }
    default:
      return { title: "Off", detail: signedIn }
  }
}
