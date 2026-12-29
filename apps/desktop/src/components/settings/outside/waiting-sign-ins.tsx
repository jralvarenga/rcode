import { Badge } from "@repo/ui/components/badge"
import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { KeyRound } from "lucide-react"
import { useState } from "react"

import {
  LevelPicker,
  levelNames,
} from "@/components/settings/outside/level-picker"
import { useApproveSignIn, useDenySignIn } from "@/hooks/outside/use-outside"
import type { OutsideLevel, WaitingSignIn } from "@/models/outside"

interface Props {
  waiting: readonly WaitingSignIn[]
}

/** Apps whose sign-in page is open, waiting for the person to let them in. */
export function WaitingSignIns({ waiting }: Props) {
  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Waiting to sign in</h3>
        <p className="text-xs text-muted-foreground">
          Only approve an app you just connected yourself, whose sign-in page
          shows the same letters. That page goes on by itself once you answer.
        </p>
      </header>
      <ul className="divide-y overflow-hidden rounded-xl border border-warning/40 bg-warning/4">
        {waiting.map((request) => (
          <WaitingRow key={request.id} request={request} />
        ))}
      </ul>
    </section>
  )
}

function WaitingRow({ request }: { request: WaitingSignIn }) {
  const { id, name, redirectHost, asks, check, isRemote } = request
  const approve = useApproveSignIn()
  const deny = useDenySignIn()
  // Start with the least it needs: reading, unless it only asked for more.
  const [level, setLevel] = useState<OutsideLevel>(
    asks === "read" ? "read" : "ask"
  )
  const isBusy = approve.isPending || deny.isPending

  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 @min-[30rem]:flex-row @min-[30rem]:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
          <KeyRound aria-hidden="true" className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="flex min-w-0 items-center gap-2 font-medium">
            <span className="truncate">{name}</span>
            <Badge className="font-mono" variant="outline">
              {check}
            </Badge>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {isRemote ? "From the internet" : "From this computer"} · Returns to{" "}
            {redirectHost} · Asks for {levelNames[asks].label.toLowerCase()}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <LevelPicker
          label={`What ${name} may do`}
          most={asks}
          onChange={setLevel}
          value={level}
        />
        <Button
          disabled={isBusy}
          onClick={() => deny.mutate(id)}
          size="sm"
          variant="ghost"
        >
          Deny
        </Button>
        <Button
          disabled={isBusy}
          onClick={() => approve.mutate({ requestId: id, level })}
          size="sm"
        >
          {approve.isPending && <Spinner />}
          Approve
        </Button>
      </div>
    </li>
  )
}
