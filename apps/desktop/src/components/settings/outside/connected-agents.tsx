import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import { useState } from "react"

import { AppMark } from "@/components/settings/outside/app-mark"
import { levelNames } from "@/components/settings/outside/level-picker"
import { useRevokeAgent } from "@/hooks/outside/use-outside"
import { formatMoment } from "@/lib/orchestration/schedule"
import type { OutsideAgent } from "@/models/outside"

interface Props {
  agents: readonly OutsideAgent[]
}

/** The apps that signed in, what each may do, and a way to sign one out. */
export function ConnectedAgents({ agents }: Props) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-base font-medium">Signed in</h3>
      {agents.length ? (
        <ul className="divide-y">
          {agents.map((agent) => (
            <AgentRow agent={agent} key={agent.id} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">
          Apps you approve show here, with a way to sign them out.
        </p>
      )}
    </section>
  )
}

function AgentRow({ agent }: { agent: OutsideAgent }) {
  const { id, name, redirectHost, level, lastUsedAt, expiresAt } = agent
  const revoke = useRevokeAgent()
  const [isConfirming, setConfirming] = useState(false)
  const isFull = level === "full"

  return (
    <li className="flex items-center gap-3 py-3.5">
      <AppMark name={name} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-medium">{name}</span>
          <span
            className={
              isFull
                ? "shrink-0 text-warning"
                : "shrink-0 text-muted-foreground"
            }
          >
            {levelNames[level].label}
          </span>
        </p>
        <p
          className="truncate text-muted-foreground"
          title={`Returns to ${redirectHost}. Signed in until ${formatMoment(expiresAt)}.`}
        >
          {lastUsedAt ? `Last used ${formatMoment(lastUsedAt)}` : "Never used"},
          signed in until {formatMoment(expiresAt)}
        </p>
      </div>
      <Button
        aria-label={`Sign out ${name}`}
        disabled={revoke.isPending}
        onClick={() => setConfirming(true)}
        size="sm"
        variant="outline"
      >
        Sign out
      </Button>
      <AlertDialog onOpenChange={setConfirming} open={isConfirming}>
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle>Sign out {name}?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              It loses access at once and has to sign in again. Chats it started
              stay, and their agents keep working.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false)
                revoke.mutate(id)
              }}
              variant="destructive"
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  )
}
