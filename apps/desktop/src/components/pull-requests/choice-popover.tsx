import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { Check, Plus } from "lucide-react"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"

export interface Choice {
  /** What a change names it by. */
  id: string
  /** What people know it by, when it isn't its id. */
  label?: string
  icon: React.ReactNode
  isOn: boolean
}

interface Props {
  /** What the plus does: "Add a label". */
  label: string
  /** Who the choices are read from: "GitHub". */
  from: string
  /** The choices, once they're read. */
  choices: Choice[] | undefined
  isPending: boolean
  refetch: () => Promise<{ error: unknown }>
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  onPick: (choice: Choice) => Promise<void>
}

/** A plus that opens a list to search. Each click changes it on its host. */
export function ChoicePopover({
  label,
  from,
  choices,
  isPending,
  refetch,
  isOpen,
  onOpenChange,
  onPick,
}: Props) {
  const [filter, setFilter] = useState("")
  const change = useMutation({ mutationFn: onPick })
  const query = filter.trim().toLowerCase()
  const found = (choices ?? []).filter(({ id, label = id }) =>
    label.toLowerCase().includes(query)
  )

  return (
    <Popover
      onOpenChange={(next) => {
        onOpenChange(next)
        if (next) setFilter("")
      }}
      open={isOpen}
    >
      <PopoverTrigger
        render={
          <Button
            aria-label={label}
            className="text-muted-foreground"
            size="icon-xs"
            title={label}
            variant="ghost"
          />
        }
      >
        <Plus aria-hidden="true" className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-80 w-60 gap-1 p-1.5">
        <Input
          aria-label={label}
          autoFocus
          className="h-7 shrink-0 text-sm"
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            const [first] = found
            if (event.key !== "Enter" || !first || change.isPending) return
            event.preventDefault()
            change.mutate(first)
          }}
          placeholder={label}
          value={filter}
        />
        {isPending ? (
          <p className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
            <Spinner /> Reading {from}
          </p>
        ) : found.length ? (
          <ul className="flex flex-col">
            {found.map((choice) => (
              <li key={choice.id}>
                <Button
                  aria-pressed={choice.isOn}
                  className="h-8 w-full justify-start gap-2 px-2 font-normal"
                  disabled={change.isPending}
                  onClick={() => change.mutate(choice)}
                  size="sm"
                  variant="ghost"
                >
                  {choice.icon}
                  <span className="min-w-0 flex-1 truncate text-left">
                    {choice.label ?? choice.id}
                  </span>
                  {change.isPending && change.variables.id === choice.id ? (
                    <Spinner />
                  ) : choice.isOn ? (
                    <Check aria-hidden="true" />
                  ) : null}
                </Button>
              </li>
            ))}
          </ul>
        ) : choices ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">
            {query ? "Nothing matches that." : "There are none to choose."}
          </p>
        ) : (
          <LoadFailed
            className="px-2 py-1.5"
            refetch={refetch}
            title="Couldn’t read the choices"
          >
            Not available right now.
          </LoadFailed>
        )}
      </PopoverContent>
    </Popover>
  )
}
