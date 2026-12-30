import { Input } from "@repo/ui/components/input"

import { FormField } from "@/components/settings/mcp/form-field"
import { readEstimate } from "@/lib/issues/dates"
import type { IssueDetail } from "@/models/issue"

/** Dates and a time estimate as they're typed. */
export type ScheduleText = { start: string; due: string; estimate: string }

/** What is wrong with them, or nothing. */
export function scheduleProblem({
  start,
  due,
  estimate,
}: ScheduleText): string | undefined {
  if (readEstimate(estimate) === undefined) {
    return "Write the time estimate like 1h 30m."
  }
  if (start && due && start > due) return "It can’t be due before it starts."
  return undefined
}

interface Props {
  /** Which ones the tracker takes. */
  fields: IssueDetail["schedule"]
  value: ScheduleText
  onChange: (value: ScheduleText) => void
  isDisabled?: boolean
}

/** When it starts, when it's due and how long it takes. */
export function ScheduleFields({ fields, value, onChange, isDisabled }: Props) {
  const isUnreadable = readEstimate(value.estimate) === undefined
  return (
    <>
      {fields.start ? (
        <FormField label="Start">
          {(ids) => (
            <Input
              {...ids}
              className="h-8"
              disabled={isDisabled}
              onChange={({ target }) =>
                onChange({ ...value, start: target.value })
              }
              type="date"
              value={value.start}
            />
          )}
        </FormField>
      ) : null}
      {fields.due ? (
        <FormField label="Due">
          {(ids) => (
            <Input
              {...ids}
              className="h-8"
              disabled={isDisabled}
              min={value.start || undefined}
              onChange={({ target }) =>
                onChange({ ...value, due: target.value })
              }
              type="date"
              value={value.due}
            />
          )}
        </FormField>
      ) : null}
      {fields.estimate ? (
        <FormField label="Time estimate">
          {(ids) => (
            <Input
              {...ids}
              aria-invalid={isUnreadable}
              autoComplete="off"
              className="h-8"
              disabled={isDisabled}
              onChange={({ target }) =>
                onChange({ ...value, estimate: target.value })
              }
              placeholder="1h 30m"
              value={value.estimate}
            />
          )}
        </FormField>
      ) : null}
    </>
  )
}
