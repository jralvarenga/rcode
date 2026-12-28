import { RadioGroupItem } from "@repo/ui/components/radio-group"
import type { ReactNode } from "react"

interface Props {
  id: string
  value: string
  icon: ReactNode
  label: string
  detail?: string
  disabled?: boolean
}

/** One option of a radio group, as a card that can be clicked anywhere. */
export function ChoiceCard({
  id,
  value,
  icon,
  label,
  detail,
  disabled,
}: Props) {
  return (
    <label
      className="flex min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2 text-sm hover:bg-muted/50 has-data-checked:border-primary/50 has-data-checked:bg-muted/50 has-data-disabled:opacity-50"
      htmlFor={id}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{label}</span>
        {detail && (
          <span className="truncate text-xs text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
      <RadioGroupItem disabled={disabled} id={id} value={value} />
    </label>
  )
}
