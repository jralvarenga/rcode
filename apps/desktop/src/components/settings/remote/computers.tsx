import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Monitor, Plus } from "lucide-react"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { AddComputer } from "@/components/settings/remote/add-computer"
import { LoadBalancing } from "@/components/settings/remote/load-balancing"
import { PairedComputer } from "@/components/settings/remote/paired-computer"
import { useComputers } from "@/hooks/computers/use-computers"

/** The computers this one hands work to, and a way to add one (FR-RM-3). */
export function Computers() {
  const { data: computers, isError, refetch } = useComputers()
  const [isAdding, setAdding] = useState(false)

  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex max-w-md flex-col gap-1">
          <h3 className="text-base font-medium">Other computers</h3>
          <p className="text-muted-foreground">
            Agents can hand tasks to rcode there, and a chat can go on there
            with its work. Both need the same repository.
          </p>
        </div>
        <Button onClick={() => setAdding(true)} size="sm" variant="outline">
          <Plus />
          Add computer
        </Button>
      </header>
      {isError ? (
        <LoadFailed refetch={refetch} title="Couldn’t read your computers">
          Your computers aren’t available right now.
        </LoadFailed>
      ) : !computers ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : computers.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {computers.map((computer) => (
            <PairedComputer computer={computer} key={computer.id} />
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-3 rounded-xl border px-4 py-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <Monitor aria-hidden="true" className="size-4" />
          </div>
          <p className="text-muted-foreground">No other computers yet.</p>
        </div>
      )}
      {Boolean(computers?.length) && (
        <LoadBalancing computers={computers ?? []} />
      )}
      <AddComputer isOpen={isAdding} onClose={() => setAdding(false)} />
    </section>
  )
}
