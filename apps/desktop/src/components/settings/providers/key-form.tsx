import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { type FormEvent, useId, useState } from "react"

import { useScrollIntoView } from "@/hooks/use-scroll-into-view"
import { useHost } from "@/lib/host/host"
import type { AgentKey } from "@/models/agents/connection"

interface Props {
  /** The keys that can be added. */
  keys: AgentKey[]
  isSaving: boolean
  onSave: (variable: string, value: string) => void
  onCancel: () => void
}

/** Takes one API key. With several kinds, it asks which one first. */
export function KeyForm({ keys, isSaving, onSave, onCancel }: Props) {
  const id = useId()
  const [variable, setVariable] = useState(keys[0]?.variable ?? "")
  const [value, setValue] = useState("")
  // The computer whose chats these are, which is where the agents run.
  const computer = useHost((state) => state.computer)
  const formRef = useScrollIntoView("open")
  const items = keys.map(({ variable, label }) => ({ value: variable, label }))
  const label = keys.find((key) => key.variable === variable)?.label

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (value.trim()) onSave(variable, value.trim())
  }

  return (
    <div className="scroll-my-8" ref={formRef}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <div className="flex flex-wrap gap-2">
          {items.length > 1 ? (
            <Select
              items={items}
              onValueChange={(next) => {
                if (next) setVariable(next)
              }}
              value={variable}
            >
              <SelectTrigger aria-label="Kind of key" className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {items.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Input
            aria-describedby={`${id}-detail`}
            aria-label={label}
            autoComplete="off"
            autoFocus
            className="min-w-48 flex-1 font-mono"
            onChange={({ target }) => setValue(target.value)}
            placeholder={`Paste your ${label}`}
            spellCheck={false}
            type="password"
            value={value}
          />
        </div>
        <p className="text-xs text-muted-foreground" id={`${id}-detail`}>
          {computer
            ? `It’s sent to ${computer.name} and stays there, in a file only its user can read.`
            : "It stays on this computer, in a file only you can read, and is never synced."}
        </p>
        <div className="flex gap-2">
          <Button disabled={isSaving || !value.trim()} size="sm" type="submit">
            Save key
          </Button>
          <Button onClick={onCancel} size="sm" type="button" variant="ghost">
            Cancel
          </Button>
        </div>
      </form>
    </div>
  )
}
