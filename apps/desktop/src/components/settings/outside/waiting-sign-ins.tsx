import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { useState } from "react"

import { CheckLetters } from "@/components/settings/outside/check-letters"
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
    <ul aria-label="Waiting to sign in" className="flex flex-col gap-3">
      {waiting.map((request) => (
        <WaitingCard key={request.id} request={request} />
      ))}
    </ul>
  )
}

function WaitingCard({ request }: { request: WaitingSignIn }) {
  const { id, name, redirectHost, asks, check, isRemote } = request
  const approve = useApproveSignIn()
  const deny = useDenySignIn()
  // Start with the least it needs: reading, unless it only asked for more.
  const [level, setLevel] = useState<OutsideLevel>(
    asks === "read" ? "read" : "ask"
  )
  const isBusy = approve.isPending || deny.isPending

  return (
    <li className="flex flex-col gap-5 rounded-2xl border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <h3 className="text-base font-medium wrap-anywhere">
            {name} wants to sign in
          </h3>
          <p className="text-muted-foreground">
            Approve it only if its page shows these letters.
          </p>
        </div>
        <CheckLetters letters={check} />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-6 gap-y-2">
        <dt className="text-muted-foreground">From</dt>
        <dd className="wrap-anywhere">
          {isRemote ? "The internet" : "This computer"}, returns to{" "}
          <span className="font-mono text-[13px]">{redirectHost}</span>
        </dd>
        <dt className="text-muted-foreground">Access</dt>
        <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <LevelPicker
            label={`What ${name} may do`}
            most={asks}
            onChange={setLevel}
            value={level}
          />
          <span className="text-muted-foreground">
            {levelNames[level].note}
          </span>
        </dd>
      </dl>
      <div className="flex justify-end gap-2">
        <Button
          disabled={isBusy}
          onClick={() => deny.mutate(id)}
          variant="ghost"
        >
          {deny.isPending && <Spinner />}
          Deny
        </Button>
        <Button
          disabled={isBusy}
          onClick={() => approve.mutate({ requestId: id, level })}
        >
          {approve.isPending && <Spinner />}
          Approve
        </Button>
      </div>
    </li>
  )
}
