import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Monitor } from "lucide-react"

import { HERE } from "@/lib/computers/balance"
import type { Computer } from "@/models/computer"

interface Props {
  computers: readonly Computer[]
  computer?: Computer
  selected?: string
  checking: boolean
  disabled: boolean
  className: string
  onChange: (id: string | undefined) => void
}

const AUTO = "auto"

/** Shows where the first prompt will go and lets the person override it. */
export function ChatComputer({
  computers,
  computer,
  selected,
  checking,
  disabled,
  className,
  onChange,
}: Props) {
  const where = computer?.name ?? "This computer"
  const items = [
    {
      value: AUTO,
      label: checking ? "Checking computers…" : `Automatic · ${where}`,
    },
    { value: HERE, label: "This computer" },
    ...computers.map(({ id, name }) => ({ value: id, label: name })),
  ]
  return (
    <Select
      disabled={disabled}
      items={items}
      onValueChange={(id) =>
        onChange(id === AUTO || id === null ? undefined : id)
      }
      value={selected ?? AUTO}
    >
      <SelectTrigger aria-label="Chat computer" className={className}>
        <Monitor aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" className="scroll-fade">
        {items.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
