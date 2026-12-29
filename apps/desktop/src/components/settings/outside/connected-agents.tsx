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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { Ellipsis, LogOut } from "lucide-react"
import { useState } from "react"

import { AppMark } from "@/components/settings/outside/app-mark"
import { levelNames } from "@/components/settings/outside/level-picker"
import { useMinute } from "@/components/sidebar/chat-status"
import { useRevokeAgent } from "@/hooks/outside/use-outside"
import { formatMoment } from "@/lib/orchestration/schedule"
import { describeLastUse, endsSoon } from "@/lib/outside/last-used"
import type { OutsideAgent } from "@/models/outside"

interface Props {
  agents: readonly OutsideAgent[]
}

/** The apps that signed in, what each may do, and a way to sign one out. */
export function ConnectedAgents({ agents }: Props) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-base font-medium">Signed in</h3>
      {agents.length ? (
        <ul className="divide-y rounded-2xl border bg-card">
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
  const now = useMinute()
  const { icon: LevelIcon, label: access } = levelNames[level]

  return (
    <li className="flex items-center gap-3.5 py-3.5 pr-3 pl-4">
      <AppMark name={name} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" title={name}>
          {name}
        </p>
        {endsSoon(expiresAt, now) ? (
          <p className="truncate text-warning">
            Has to sign in again {formatMoment(expiresAt)}
          </p>
        ) : (
          <p className="truncate text-muted-foreground">
            {describeLastUse(lastUsedAt, now)}
          </p>
        )}
      </div>
      <span
        className={cn(
          "flex shrink-0 items-center gap-1.5",
          level === "full" ? "text-warning" : "text-muted-foreground"
        )}
      >
        <LevelIcon aria-hidden="true" className="size-3.5" />
        {access}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Options for ${name}`}
              className="text-muted-foreground"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex flex-col gap-0.5 py-1.5 font-normal">
              <span>Signed in until {formatMoment(expiresAt)}</span>
              <span className="wrap-anywhere">Returns to {redirectHost}</span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={revoke.isPending}
            onClick={() => setConfirming(true)}
            variant="destructive"
          >
            <LogOut />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
