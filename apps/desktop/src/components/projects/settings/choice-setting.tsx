import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { useId } from "react"

import { SettingRow } from "@/components/settings/worktrees/setting-row"
import { sourceNames } from "@/lib/projects/setting-sources"
import type { SettingSource } from "@/models/project-settings"

const INHERIT = "inherit"

export type Choice = { value: string; label: string }

interface Props {
  title: string
  /** What else the row says, under where its value comes from. */
  note?: string
  choices: readonly Choice[]
  /** The project's own choice, or `undefined` while it inherits. */
  value: string | undefined
  /** What it would be without one, and from where. */
  inherited: { value: string; source: SettingSource }
  onChange: (value: string | undefined) => void
  disabled?: boolean
}

/** A project setting picked from a list, which can go back to inheriting. */
export function ChoiceSetting({
  title,
  note,
  choices,
  value,
  inherited,
  onChange,
  disabled = false,
}: Props) {
  const id = useId()
  const labelOf = (wanted: string) =>
    choices.find((choice) => choice.value === wanted)?.label ?? wanted
  const inheritLabel = `Inherit · ${labelOf(inherited.value)}`
  const items = [
    { value: INHERIT, label: inheritLabel },
    ...choices.map(({ value, label }) => ({ value, label })),
  ]
  const detail =
    value === undefined
      ? `${sourceNames[inherited.source]}.`
      : `Set for this project. Without it: ${labelOf(inherited.value)}.`

  return (
    <SettingRow
      control={
        <Select
          disabled={disabled}
          items={items}
          onValueChange={(next) =>
            onChange(next === INHERIT || next === null ? undefined : next)
          }
          value={value ?? INHERIT}
        >
          <SelectTrigger
            aria-describedby={`${id}-detail`}
            className="w-52"
            id={id}
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            <SelectItem value={INHERIT}>{inheritLabel}</SelectItem>
            <SelectSeparator />
            {choices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      detail={note ? `${detail} ${note}` : detail}
      detailId={`${id}-detail`}
      title={<label htmlFor={id}>{title}</label>}
    />
  )
}
