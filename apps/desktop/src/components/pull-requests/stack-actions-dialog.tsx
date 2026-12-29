import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { WorkingRing } from "@/components/working-ring"
import { mergeMethods } from "@/lib/pull-requests/merging"
import {
  mergeScope,
  mergeStepWords,
  rebaseScope,
  rebaseStepWords,
  type StackAction,
  type StepStatus,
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
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-lg">
        <StackForm
          action={last.action}
          key={`${last.url}:${last.action}`}
          url={last.url}
        />
      </DialogContent>
    </Dialog>
  )
}

const titles: Record<StackAction, string> = {
  merge: "Merge stack",
  rebase: "Rebase stack",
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

  return (
    <>
      <DialogHeader>
        <DialogTitle>{titles[action]}</DialogTitle>
        <DialogDescription>
          {action === "merge"
            ? "Merges each pull request base first. Each one is read again right before it’s merged, at the commit shown here, and the merge stops at the first one that can’t."
            : "Rebases each branch onto the one below it, then pushes them together, only over the commits shown here. Nothing is pushed if one doesn’t apply, and your checkouts aren’t touched."}
        </DialogDescription>
      </DialogHeader>
      {shown ? (
        action === "merge" ? (
          <MergeForm
            isOtherRunning={isOtherRunning}
            plan={shown}
            run={run}
            url={url}
          />
        ) : (
          <RebaseForm
            isOtherRunning={isOtherRunning}
            plan={shown}
            run={run}
            url={url}
          />
        )
      ) : plan.isError && !run ? (
        <LoadFailed refetch={plan.refetch} title="Couldn’t read the stack">
          The stack couldn’t be read.
        </LoadFailed>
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
  const count = scope.steps.length
  const isRunning = run !== undefined && !run.isDone

  return (
    <>
      <StepList
        rows={scope.steps.map((step) => ({
          number: step.number,
          title: step.title,
          commit: step.commit,
          words: mergeStepWords(step, scope.trunk),
        }))}
        statuses={run?.statuses}
      />
      {scope.isNative && !run ? (
        <p className="text-sm text-muted-foreground">
          GitHub keeps this stack itself, so it lands them in one merge.
        </p>
      ) : null}
      {blocker && !run ? <Blocker>{blocker}</Blocker> : null}
      {scope.canBypass && !run && !scope.blocker ? (
        // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground">
          <Checkbox
            // The label is the hit area, and its own would make this scroll.
            className="after:hidden"
            checked={isBypassing}
            onCheckedChange={(checked) => setBypassing(checked === true)}
          />
          Use admin rights to bypass the rules of each one
        </label>
      ) : null}
      <DialogFooter>
        {run?.isDone ? (
          <Button onClick={closeStackDialog}>Done</Button>
        ) : (
          <>
            <Button onClick={closeStackDialog} variant="ghost">
              {isRunning ? "Hide" : "Cancel"}
            </Button>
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
                {isRunning
                  ? "Merging…"
                  : `${method ? mergeMethods[method] : "Merge"} ${count} ${count === 1 ? "pull request" : "pull requests"}`}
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
                        <DropdownMenuRadioItem
                          closeOnSelect
                          key={id}
                          value={id}
                        >
                          {mergeMethods[id]}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </>
        )}
      </DialogFooter>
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
  const count = scope.steps.length
  const isRunning = run !== undefined && !run.isDone
  const phase = run?.phase ? phases[run.phase] : undefined

  return (
    <>
      <StepList
        rows={scope.steps.map((step) => ({
          number: step.number,
          title: step.title,
          commit: step.commit,
          words: rebaseStepWords(step),
        }))}
        statuses={run?.statuses}
      />
      {phase ? (
        <p className="text-sm text-muted-foreground" role="status">
          {phase}
        </p>
      ) : null}
      {blocker && !run ? <Blocker>{blocker}</Blocker> : null}
      <DialogFooter>
        {run?.isDone ? (
          <Button onClick={closeStackDialog}>Done</Button>
        ) : (
          <>
            <Button onClick={closeStackDialog} variant="ghost">
              {isRunning ? "Hide" : "Cancel"}
            </Button>
            <Button
              disabled={Boolean(blocker) || isRunning}
              onClick={() => void rebaseStack(url, plan, scope)}
            >
              {isRunning ? <Spinner /> : null}
              {isRunning
                ? "Rebasing…"
                : `Rebase ${count} ${count === 1 ? "branch" : "branches"}`}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  )
}

interface Row {
  number: number
  title: string
  commit: string
  words: string
}

function StepList({
  rows,
  statuses,
}: {
  rows: Row[]
  statuses: Record<number, StepStatus> | undefined
}) {
  return (
    <div className="-mx-2 max-h-80 scroll-fade overflow-y-auto">
      <ol className="flex flex-col">
        {rows.map((row, index) => (
          <li
            className="flex items-center gap-3 rounded-lg px-2 py-2"
            key={row.number}
          >
            <span className="w-4 shrink-0 text-center font-mono text-xs text-muted-foreground tabular-nums">
              {statuses ? (
                <StatusIcon status={statuses[row.number] ?? "waiting"} />
              ) : (
                index + 1
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm" title={row.title}>
                <span className="text-muted-foreground">#{row.number}</span>{" "}
                {row.title}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {statuses
                  ? statusWords[statuses[row.number] ?? "waiting"]
                  : row.words}
              </span>
            </span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {row.commit.slice(0, 7)}
            </span>
          </li>
        ))}
      </ol>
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
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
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
    <div className="flex flex-col gap-1">
      {[0, 1, 2].map((row) => (
        <div className="flex items-center gap-3 px-0 py-2" key={row}>
          <Skeleton className="size-4 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  )
}
