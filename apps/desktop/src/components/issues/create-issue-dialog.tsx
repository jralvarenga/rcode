import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Kbd } from "@repo/ui/components/kbd"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ChevronDown } from "lucide-react"
import { useState } from "react"

import { ComposeDialog } from "@/components/git/compose-dialog"
import { MessageEditor } from "@/components/git/message-editor"
import { SideGroup } from "@/components/git/side-group"
import { PlacePicker } from "@/components/issues/place-picker"
import { PriorityMenu } from "@/components/issues/priority-menu"
import {
  ScheduleFields,
  type ScheduleText,
  scheduleProblem,
} from "@/components/issues/schedule-fields"
import { TemplatePicker } from "@/components/issues/template-picker"
import { TrackerIcon } from "@/components/issues/tracker-icon"
import { useMessageDraft } from "@/hooks/git/use-message-draft"
import { useSingleRun } from "@/hooks/git/use-single-run"
import { showError } from "@/lib/errors"
import { issueAccountKey } from "@/lib/issues/accounts"
import { fromMarkdown } from "@/lib/issues/bodies"
import { fromDateField, readEstimate } from "@/lib/issues/dates"
import type { IssueScope } from "@/lib/issues/inbox"
import { issueLink } from "@/lib/issues/links"
import { createIssue, issuePlacesOptions } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import { dropPictures, settlePictures } from "@/lib/pictures/pending"
import { newIssuePage, takesPictures } from "@/lib/pictures/sites"
import { isMac } from "@/lib/platform"
import type {
  IssueAccount,
  IssuePlace,
  IssueTemplate,
  NewIssue,
} from "@/models/issue"

interface Props {
  accounts: IssueAccount[]
  /** What the list is narrowed to, which is where a new one starts. */
  scope: IssueScope | undefined
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
}

/** Writes an issue on any connected tracker, then opens it. */
export function CreateIssueDialog(props: Props) {
  const { isOpen, accounts } = props
  // Each time it opens starts over, and it stays while it animates out.
  const [visit, setVisit] = useState({ count: 0, isOpen: false })
  if (visit.isOpen !== isOpen) {
    setVisit({ count: visit.count + Number(isOpen), isOpen })
  }
  const [first] = accounts
  if (!first || visit.count === 0) return null
  return <CreateForm {...props} first={first} key={visit.count} />
}

const noSchedule: ScheduleText = { start: "", due: "", estimate: "" }

function CreateForm({
  accounts,
  scope,
  first,
  isOpen,
  onOpenChange,
}: Props & { first: IssueAccount }) {
  const navigate = useNavigate()
  const runOnce = useSingleRun()
  const text = useMessageDraft({ title: "", body: "" })
  const [accountKey, setAccountKey] = useState(() =>
    issueAccountKey(
      accounts.find(({ tracker }) => tracker === scope?.tracker) ?? first
    )
  )
  const account =
    accounts.find((one) => issueAccountKey(one) === accountKey) ?? first
  const { tracker } = account
  const { name, term, place: noun, takes } = trackerWords(tracker)
  const [chosen, setChosen] = useState<IssuePlace>()
  const [priority, setPriority] = useState<number | null>(null)
  const [schedule, setSchedule] = useState(noSchedule)
  const [template, setTemplate] = useState<IssueTemplate>()
  const places = useQuery(issuePlacesOptions(account)).data
  // The one the list is narrowed to, or the only one there is.
  const place =
    chosen ??
    (scope?.tracker === tracker && scope.place
      ? places?.find((one) => one.name === scope.place)
      : undefined) ??
    (places?.length === 1 ? places[0] : undefined)
  const hasPriority = takes.includes("priority")
  const fields = {
    start: takes.includes("start"),
    due: takes.includes("due"),
    estimate: takes.includes("estimate"),
  }
  // What was typed for another tracker doesn't go to this one.
  const planned: ScheduleText = {
    start: fields.start ? schedule.start : "",
    due: fields.due ? schedule.due : "",
    estimate: fields.estimate ? schedule.estimate : "",
  }

  const create = useMutation({
    mutationFn: async (issue: NewIssue) => {
      const page = newIssuePage(account, issue.place)
      const body = await settlePictures({ page }, issue.body)
      const url = await createIssue(account, { ...issue, body })
      dropPictures(issue.body)
      return url
    },
    meta: { errorTitle: `Couldn’t create the ${term}` },
  })

  /** Puts its text in place of the last one's, and after what was written. */
  function startFrom(next: IssueTemplate | undefined): void {
    const { title, body } = text
    const isTitleFree = !title.trim() || title === template?.title
    const isBodyFree = !body.trim() || body.trim() === template?.body.trim()
    const added = next?.body ?? ""
    text.replace({
      title: isTitleFree ? (next?.title ?? "") : title,
      body: isBodyFree
        ? added
        : [body.trimEnd(), added].filter(Boolean).join("\n\n"),
    })
    setTemplate(next)
  }

  async function submit(): Promise<void> {
    const { title, body } = await text.settle()
    const problem = !title
      ? "Write a title first."
      : !place
        ? `Choose a ${noun} first.`
        : scheduleProblem(planned)
    if (problem || !place) {
      showError(problem ?? "", `Couldn’t create the ${term}`, {
        id: "create-issue",
      })
      return
    }
    const url = await create
      .mutateAsync({
        place: place.id,
        title,
        body: body
          ? fromMarkdown(body, tracker === "jira" ? "adf" : "markdown")
          : "",
        priority: hasPriority ? priority : null,
        start: fromDateField(planned.start),
        due: fromDateField(planned.due),
        estimateMinutes: readEstimate(planned.estimate) ?? null,
        template: template?.id,
        labels: template?.labels,
      })
      // A failed one shows its toast and keeps what was written.
      .catch(() => undefined)
    if (!url) return
    onOpenChange(false)
    void navigate(issueLink(url))
  }

  return (
    <ComposeDialog
      actions={
        <Button disabled={create.isPending} size="sm" type="submit">
          {create.isPending ? <Spinner /> : null}
          {create.isPending ? "Creating…" : `Create ${term}`}
          {create.isPending ? null : (
            <Kbd className="bg-primary-foreground/15 text-primary-foreground">
              {isMac ? "⌘↵" : "Ctrl ↵"}
            </Kbd>
          )}
        </Button>
      }
      description={`On ${name}`}
      isBusy={create.isPending}
      onClose={() => onOpenChange(false)}
      onSubmit={() => void runOnce(submit)}
      open={isOpen}
      side={
        <div className="-m-4 flex min-h-0 flex-1 scroll-fade flex-col gap-5 p-4 md:overflow-y-auto">
          <SideGroup title="Tracker">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={`Tracker: ${name}`}
                    className="w-full justify-start font-normal"
                    disabled={create.isPending || accounts.length < 2}
                    size="sm"
                    type="button"
                    variant="outline"
                  />
                }
              >
                <TrackerIcon tracker={tracker} />
                <span className="min-w-0 flex-1 truncate text-left">
                  {name}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="text-muted-foreground"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-56">
                <DropdownMenuRadioGroup
                  onValueChange={(key: string) => {
                    setAccountKey(key)
                    setChosen(undefined)
                    setTemplate(undefined)
                  }}
                  value={issueAccountKey(account)}
                >
                  {accounts.map((one) => (
                    <DropdownMenuRadioItem
                      key={issueAccountKey(one)}
                      value={issueAccountKey(one)}
                    >
                      <TrackerIcon tracker={one.tracker} />
                      {trackerWords(one.tracker).name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </SideGroup>
          <SideGroup title={`${noun.charAt(0).toUpperCase()}${noun.slice(1)}`}>
            <PlacePicker
              account={account}
              isDisabled={create.isPending}
              key={accountKey}
              onChange={(next) => {
                setChosen(next)
                if (next.id !== place?.id) setTemplate(undefined)
              }}
              place={place}
            />
          </SideGroup>
          {place && takes.includes("templates") ? (
            <TemplatePicker
              account={account}
              isDisabled={create.isPending}
              onChange={startFrom}
              place={place}
              template={template}
            />
          ) : null}
          {hasPriority ? (
            <SideGroup title="Priority">
              <PriorityMenu
                className="-ml-2 self-start"
                isDisabled={create.isPending}
                level={priority}
                onChange={setPriority}
                tracker={tracker}
              />
            </SideGroup>
          ) : null}
          {fields.due ? (
            <div className="flex flex-col gap-3">
              <ScheduleFields
                fields={fields}
                isDisabled={create.isPending}
                onChange={setSchedule}
                value={schedule}
              />
            </div>
          ) : null}
        </div>
      }
      title={`New ${term}`}
      tools={
        <p className="px-2 text-xs text-muted-foreground">
          Created as {account.login}.
        </p>
      }
    >
      <MessageEditor
        bodyPlaceholder="Say what it’s about, in Markdown."
        canAddPictures={takesPictures(tracker)}
        draft={text}
        isWriting={create.isPending}
        titleLabel="Title"
        titlePlaceholder="Title"
      />
    </ComposeDialog>
  )
}
