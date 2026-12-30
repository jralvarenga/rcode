import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { Pencil } from "lucide-react"
import { useState } from "react"

import {
  ScheduleFields,
  type ScheduleText,
  scheduleProblem,
} from "@/components/issues/schedule-fields"
import { StatusGroup } from "@/components/pull-requests/status-group"
import { showError } from "@/lib/errors"
import {
  formatDay,
  formatEstimate,
  fromDateField,
  isPast,
  readDate,
  readEstimate,
  toDateField,
} from "@/lib/issues/dates"
import { changeIssue } from "@/lib/issues/queries"
import type { IssueDay, IssueDetail } from "@/models/issue"

interface Props {
  issue: IssueDetail
}

/** Its dates and time estimate: those it has, and those rcode can set. */
export function IssueSchedule({ issue }: Props) {
  const { schedule } = issue
  const start = readDate(issue.startAt)
  const due = readDate(issue.dueAt)
  const isLate =
    due !== undefined && issue.state.category === "open" && isPast(due)
  const rows = [
    {
      name: "Start",
      value: start && formatDay(start),
      canSet: schedule.start,
    },
    {
      name: "Due",
      value: due && `${formatDay(due)}${isLate ? ", late" : ""}`,
      isLate,
      canSet: schedule.due,
    },
    {
      name: "Estimate",
      value: issue.estimateMinutes
        ? formatEstimate(issue.estimateMinutes)
        : undefined,
      canSet: schedule.estimate,
    },
  ].filter(({ value, canSet }) => value || canSet)
  if (!rows.length) return null
  const canEdit =
    issue.permissions.edit && Object.values(schedule).includes(true)
  return (
    <StatusGroup
      action={canEdit ? <EditSchedule issue={issue} /> : null}
      index={3}
      title="Schedule"
    >
      <dl className="flex flex-col">
        {rows.map(({ name, value, isLate }) => (
          <div className="flex h-8 items-center gap-2" key={name}>
            <dt className="w-20 text-muted-foreground">{name}</dt>
            <dd
              className={
                isLate
                  ? "text-destructive"
                  : value
                    ? undefined
                    : "text-muted-foreground"
              }
            >
              {value ?? "None"}
            </dd>
          </div>
        ))}
      </dl>
    </StatusGroup>
  )
}

function EditSchedule({ issue }: Props) {
  const [text, setText] = useState<ScheduleText>()
  const save = useMutation({
    mutationFn: ({ start, due, estimate }: ScheduleText) => {
      const kept = readText(issue)
      return changeIssue(issue.url, {
        kind: "schedule",
        // One left as it was keeps its time of the day.
        start: dayOf(start, kept.start, issue.startAt),
        due: dayOf(due, kept.due, issue.dueAt),
        estimateMinutes: readEstimate(estimate) ?? null,
      })
    },
    onSuccess: () => setText(undefined),
    meta: { errorTitle: "The schedule wasn’t changed" },
  })
  return (
    <Popover
      onOpenChange={(isOpen) => {
        if (!save.isPending) setText(isOpen ? readText(issue) : undefined)
      }}
      open={text !== undefined}
    >
      <PopoverTrigger
        render={
          <Button
            aria-label="Edit the schedule"
            className="text-muted-foreground"
            size="icon-xs"
            title="Edit the schedule"
            variant="ghost"
          />
        }
      >
        <Pencil aria-hidden="true" className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        {text ? (
          <form
            className="flex flex-col gap-3 text-sm"
            onSubmit={(event) => {
              event.preventDefault()
              const problem = scheduleProblem(text)
              if (problem) showError(problem, "The schedule wasn’t changed")
              else save.mutate(text)
            }}
          >
            <ScheduleFields
              fields={issue.schedule}
              isDisabled={save.isPending}
              onChange={setText}
              value={text}
            />
            <Button
              className="self-end"
              disabled={save.isPending}
              size="sm"
              type="submit"
            >
              {save.isPending ? <Spinner /> : null}
              Save
            </Button>
          </form>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

function readText({
  startAt,
  dueAt,
  estimateMinutes,
}: IssueDetail): ScheduleText {
  return {
    start: toDateField(readDate(startAt)),
    due: toDateField(readDate(dueAt)),
    estimate: estimateMinutes ? formatEstimate(estimateMinutes) : "",
  }
}

function dayOf(
  field: string,
  before: string,
  value: string | null
): IssueDay | null {
  const at = field === before ? readDate(value)?.getTime() : undefined
  return at === undefined ? fromDateField(field) : { on: field, at }
}
