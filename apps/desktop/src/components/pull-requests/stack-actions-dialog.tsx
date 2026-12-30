import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { Check, ChevronDown, Circle, CircleAlert, Minus, X } from "lucide-react"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import {
  RailBranch,
  RailRow,
  StackRail,
} from "@/components/pull-requests/stack-rail"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { WorkingRing } from "@/components/working-ring"
import { mergeMethods } from "@/lib/pull-requests/merging"
import {
  mergeNote,
  mergeScope,
  rebaseNote,
  rebaseScope,
  type StackAction,
  type StepStatus,
  trunkOf,
} from "@/lib/pull-requests/stack-actions"
import {
  closeStackDialog,
  mergeStack,
  rebaseStack,
  type StackRun,
  stackPlanOptions,
  useStackActions,
} from "@/lib/pull-requests/stack-run"
import type { MergeMethod } from "@/models/pull-request"
import type { StackPlan } from "@/models/pull-request-stack"

/**
 * Confirms merging or rebasing a whole GitHub stack, lists what happens to
 * each pull request in order, and follows each one while it runs. Open from
 * anywhere with `openStackDialog`.
 */
export function StackActionsDialog() {
  const open = useStackActions((state) => state.open)
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(open)
  if (open && open !== last) setLast(open)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) closeStackDialog()
      }}
      open={open !== undefined}
    >
      <DialogContent className="gap-0 overflow-hidden rounded-2xl p-0 motion-reduce:animate-none sm:max-w-md">
        <StackForm
          action={last.action}
          key={`${last.url}:${last.action}`}
          url={last.url}
        />
      </DialogContent>
    </Dialog>
  )
}

/** What will have happened, once it's known how many there are. */
function titleOf(
  action: StackAction,
  url: string,
  plan: StackPlan | undefined
): string {
  if (!plan) return action === "merge" ? "Merge stack" : "Rebase stack"
  const count =
    action === "merge"
      ? mergeScope(plan, url).steps.length
      : plan.members.length
  const trunk = trunkOf(plan)
  return action === "merge"
    ? `Merge ${count} ${count === 1 ? "pull request" : "pull requests"} into ${trunk}`
    : `Rebase ${count} ${count === 1 ? "branch" : "branches"} onto ${trunk}`
}

function StackForm({ url, action }: { url: string; action: StackAction }) {
  const run = useStackActions((state) =>
    state.run?.url === url && state.run.action === action
      ? state.run
      : undefined
  )
  const isOtherRunning = useStackActions(
    (state) => state.run !== undefined && !state.run.isDone && run === undefined
  )
  // What was confirmed stays while it runs, so the list never moves.
  const plan = useQuery({ ...stackPlanOptions(url), enabled: !run })
  const shown = run?.plan ?? plan.data
  const Form = action === "merge" ? MergeForm : RebaseForm

  return (
    <>
      <DialogHeader className="px-6 pt-5 pr-14 pb-4">
        <DialogTitle className="text-base leading-snug wrap-anywhere">
          {titleOf(action, url, shown)}
        </DialogTitle>
        <DialogDescription>
          {action === "merge"
            ? "Base first, stopping at the first one that can’t merge."
            : "They’re pushed together, or not at all if one doesn’t apply. Your checkouts aren’t touched."}
        </DialogDescription>
      </DialogHeader>
      {shown ? (
        <Form
          isOtherRunning={isOtherRunning}
          plan={shown}
          run={run}
          url={url}
        />
      ) : plan.isError && !run ? (
        <div className="border-t px-6 py-5">
          <LoadFailed refetch={plan.refetch} title="Couldn’t read the stack">
            The stack couldn’t be read.
          </LoadFailed>
        </div>
      ) : (
        <ListSkeleton />
      )}
    </>
  )
}

interface FormProps {
  url: string
  plan: StackPlan
  run: StackRun | undefined
  isOtherRunning: boolean
}

function MergeForm({ url, plan, run, isOtherRunning }: FormProps) {
  const scope = mergeScope(plan, url)
  const [chosen, setChosen] = useState<MergeMethod>()
  const [isBypassing, setBypassing] = useState(false)
  const method =
    (chosen && plan.methods.includes(chosen) ? chosen : undefined) ??
    (plan.defaultMethod && plan.methods.includes(plan.defaultMethod)
      ? plan.defaultMethod
      : plan.methods[0])
  const blocker =
    scope.blocker ??
    (isOtherRunning ? "Another stack is being merged or rebased." : null)
  const isRunning = run !== undefined && !run.isDone

  return (
    <>
      <StepList
        notes={scope.steps.map((step) => mergeNote(step, scope))}
        plan={plan}
        statuses={run?.statuses}
        steps={scope.steps}
      />
      <Footer
        aside={
          isRunning ? (
            GOES_ON
          ) : run ? null : blocker ? (
            <Blocker>{blocker}</Blocker>
          ) : scope.canBypass ? (
            // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
            <label className="flex items-center gap-2.5 transition-colors duration-150 hover:text-foreground">
              <Checkbox
                // The label is the hit area, and its own would make this scroll.
                className="after:hidden"
                checked={isBypassing}
                onCheckedChange={(checked) => setBypassing(checked === true)}
              />
              Bypass the rules as an admin
            </label>
          ) : scope.isNative ? (
            "GitHub lands them all in one merge."
          ) : null
        }
        isDone={run?.isDone ?? false}
      >
        <div className="flex gap-px">
          <Button
            className={cn(plan.methods.length > 1 && "rounded-r-none")}
            disabled={Boolean(blocker) || isRunning || !method}
            onClick={() => {
              if (!method) return
              void mergeStack(url, plan, scope, method, isBypassing)
            }}
          >
            {isRunning ? <Spinner /> : null}
            {isRunning ? "Merging…" : method ? mergeMethods[method] : "Merge"}
          </Button>
          {plan.methods.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label="Choose how to merge"
                    className="rounded-l-none"
                    disabled={isRunning || Boolean(run)}
                    size="icon"
                  />
                }
              >
                <ChevronDown aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuRadioGroup
                  onValueChange={(value) => setChosen(value as MergeMethod)}
                  value={method}
                >
                  {plan.methods.map((id) => (
                    <DropdownMenuRadioItem closeOnSelect key={id} value={id}>
                      {mergeMethods[id]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </Footer>
    </>
  )
}

const phases: Partial<Record<NonNullable<StackRun["phase"]>, string>> = {
  fetching: "Fetching the branches…",
  pushing: "Pushing the branches…",
}

function RebaseForm({ url, plan, run, isOtherRunning }: FormProps) {
  const scope = rebaseScope(plan)
  const blocker =
    scope.blocker ??
    (isOtherRunning ? "Another stack is being merged or rebased." : null)
  const isRunning = run !== undefined && !run.isDone
  const phase = run?.phase ? phases[run.phase] : undefined

  return (
    <>
      <StepList
        notes={scope.steps.map(rebaseNote)}
        plan={plan}
        statuses={run?.statuses}
        steps={scope.steps}
      />
      <Footer
        aside={
          isRunning ? (
            <span role="status">{phase ?? GOES_ON}</span>
          ) : blocker && !run ? (
            <Blocker>{blocker}</Blocker>
          ) : null
        }
        isDone={run?.isDone ?? false}
      >
        <Button
          disabled={Boolean(blocker) || isRunning}
          onClick={() => void rebaseStack(url, plan, scope)}
        >
          {isRunning ? <Spinner /> : null}
          {isRunning ? "Rebasing…" : "Rebase and push"}
        </Button>
      </Footer>
    </>
  )
}

const GOES_ON = "It goes on if you close this."

interface FooterProps {
  /** What holds it back, a choice, or how it's going. */
  aside: React.ReactNode
  isDone: boolean
  /** The action, which Done takes the place of at the end. */
  children: React.ReactNode
}

function Footer({ aside, isDone, children }: FooterProps) {
  return (
    <footer className="flex shrink-0 items-center justify-between gap-6 border-t px-6 py-4">
      <div className="min-w-0 text-muted-foreground">{aside}</div>
      {isDone ? (
        <Button onClick={closeStackDialog}>Done</Button>
      ) : (
        <div className="shrink-0">{children}</div>
      )}
    </footer>
  )
}

interface StepListProps {
  plan: StackPlan
  steps: readonly { number: number; title: string; commit: string }[]
  /** What is out of the ordinary about each step, in the same order. */
  notes: readonly (string | undefined)[]
  statuses: Record<number, StepStatus> | undefined
}

/** The branch it all goes into, then each pull request on the way up. */
function StepList({ plan, steps, notes, statuses }: StepListProps) {
  return (
    <div className="max-h-90 scroll-fade overflow-y-auto border-t px-3 py-2">
      <StackRail label="What happens, in order">
        <RailBranch className="h-12" name={trunkOf(plan)} />
        {steps.map((step, index) => {
          const member = plan.members.find(
            ({ number }) => number === step.number
          )
          const status = statuses?.[step.number] ?? "waiting"
          return (
            <RailRow
              className="h-12"
              icon={
                statuses ? (
                  <StatusIcon status={status} />
                ) : (
                  <PullRequestIcon state={member?.state ?? "open"} />
                )
              }
              key={step.number}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 gap-2">
                  <span className="truncate" title={step.title}>
                    {step.title}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    #{step.number}
                  </span>
                </span>
                <span
                  className="truncate font-mono text-xs text-muted-foreground"
                  title={`${member?.headRef} at ${step.commit.slice(0, 7)}`}
                >
                  {member?.headRef}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {statuses ? statusWords[status] : notes[index]}
              </span>
            </RailRow>
          )
        })}
      </StackRail>
    </div>
  )
}

const statusWords: Record<StepStatus, string> = {
  waiting: "Waiting",
  working: "Working…",
  done: "Done",
  unchanged: "Already up to date",
  failed: "Stopped here",
  skipped: "Not changed",
}

function StatusIcon({ status }: { status: StepStatus }) {
  const className = "size-4"
  switch (status) {
    case "working":
      return <WorkingRing className={className} />
    case "done":
      return (
        <Check
          aria-label="Done"
          className={cn(className, "text-success")}
          role="img"
        />
      )
    case "unchanged":
      return (
        <Check
          aria-label="Already up to date"
          className={cn(className, "text-muted-foreground")}
          role="img"
        />
      )
    case "failed":
      return (
        <X
          aria-label="Stopped here"
          className={cn(className, "text-destructive")}
          role="img"
        />
      )
    case "skipped":
      return (
        <Minus
          aria-label="Not changed"
          className={cn(className, "text-muted-foreground")}
          role="img"
        />
      )
    default:
      return (
        <Circle
          aria-label="Waiting"
          className={cn(className, "text-muted-foreground/60")}
          role="img"
        />
      )
  }
}

function Blocker({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-2">
      <CircleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-warning"
      />
      {children}
    </p>
  )
}

function ListSkeleton() {
  return (
    <div
      aria-label="Reading the stack"
      className="flex flex-col border-t px-3 py-2"
      role="status"
    >
      {[0, 1, 2, 3].map((row) => (
        <div className="flex h-12 items-center gap-3 px-3" key={row}>
          <Skeleton className="size-4 rounded-full" />
          <Skeleton className={cn("h-4", row ? "w-3/5" : "w-16")} />
        </div>
      ))}
    </div>
  )
}
