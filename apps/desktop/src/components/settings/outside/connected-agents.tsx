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
import { Cable } from "lucide-react"
import { useState } from "react"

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
    <section className="flex flex-col gap-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-base font-medium">Signed-in apps</h3>
        {agents.length > 0 && (
          <p className="font-mono text-xs text-muted-foreground">
            {agents.length} signed in
          </p>
        )}
      </header>
      {agents.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {agents.map((agent) => (
            <AgentRow agent={agent} key={agent.id} />
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-3 rounded-xl border px-4 py-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <Cable aria-hidden="true" className="size-4" />
          </div>
          <p className="text-muted-foreground">No apps signed in yet.</p>
        </div>
      )}
    </section>
  )
}

function AgentRow({ agent }: { agent: OutsideAgent }) {
  const { id, name, redirectHost, level, lastUsedAt, expiresAt } = agent
  const revoke = useRevokeAgent()
  const [isConfirming, setConfirming] = useState(false)
  const { icon: Icon, label } = levelNames[level]
  const details = [
    redirectHost,
    lastUsedAt ? `Last used ${formatMoment(lastUsedAt)}` : "Never used",
    `Signed in until ${formatMoment(expiresAt)}`,
  ]

  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <Cable aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{name}</span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs text-muted-foreground">
            <Icon aria-hidden="true" className="size-3" />
            {label}
          </span>
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {details.join(" · ")}
        </p>
      </div>
      <Button
        aria-label={`Sign out ${name}`}
        disabled={revoke.isPending}
        onClick={() => setConfirming(true)}
        size="sm"
        variant="ghost"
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
