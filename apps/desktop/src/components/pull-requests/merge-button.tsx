import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import {
  Check,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleX,
  Minus,
  X,
} from "lucide-react"
import { useState } from "react"

import { WorkingRing } from "@/components/working-ring"
import {
  canBypass,
  type MergeReadiness,
  mergeConditions,
  mergeMethods,
  mergeReadiness,
} from "@/lib/pull-requests/merging"
import { changePullRequest } from "@/lib/pull-requests/queries"
import type { StepTone } from "@/lib/pull-requests/readiness"
import type { MergeMethod, PullRequestDetail } from "@/models/pull-request"

const looks = {
  ready: { dot: "bg-success", title: "Ready to merge", icon: CircleCheck },
  waiting: {
    dot: "bg-working",
    title: "Waiting to merge",
    icon: CircleDashed,
  },
  blocked: {
    dot: "bg-warning",
    title: "Merge conditions not met",
    icon: CircleX,
  },
} satisfies Record<MergeReadiness, unknown>

/** Says what the merge still needs, and merges it on GitHub. */
export function MergeButton({ pr }: { pr: PullRequestDetail }) {
  const { methods, defaultMethod, canMerge } = pr.merging
  const [chosen, setChosen] = useState<MergeMethod>()
  const [isBypassing, setBypassing] = useState(false)
  const merging = useMutation({
    mutationFn: (method: MergeMethod) =>
      changePullRequest(pr.url, {
        kind: "merge",
        method,
        commit: pr.headSha,
        bypass: bypasses,
      }),
  })
  const isOpen = pr.state === "open" || pr.state === "draft"
  const method =
    chosen ??
    (defaultMethod && methods.includes(defaultMethod)
      ? defaultMethod
      : methods[0])
  if (!isOpen || !canMerge || !method) return null

  const readiness = mergeReadiness(pr)
  const { dot, title, icon: Icon } = looks[readiness]
  const isBypassable = canBypass(pr)
  const bypasses = isBypassing && isBypassable
  const canSend = !merging.isPending && (readiness === "ready" || bypasses)

  return (
    <Popover
      onOpenChange={(next) => {
        // Going past the rules is chosen again every time.
        if (!next) return
        setBypassing(false)
        merging.reset()
      }}
    >
      <PopoverTrigger
        render={
          <Button
            aria-label={`Merge: ${title}`}
            className="group"
            size="sm"
            variant="ghost"
          />
        }
      >
        <span
          aria-hidden="true"
          className={cn(
            "mr-1 size-2 rounded-full transition-colors duration-250 motion-reduce:transition-none",
            dot
          )}
        />
        Merge
        <ChevronDown
          aria-hidden="true"
          className="transition-transform duration-200 group-aria-expanded:rotate-180 motion-reduce:transition-none"
        />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-88 gap-4 bg-popover"
        sideOffset={8}
      >
        <h3 className="flex items-center gap-2.5 font-medium">
          <Icon aria-hidden="true" className="size-4" />
          {title}
        </h3>
        <ul className="flex flex-col gap-3">
          {mergeConditions(pr).map(({ tone, label }) => (
            <li className="flex items-center gap-2.5" key={label}>
              <ConditionIcon tone={tone} />
              <span className="min-w-0">{label}</span>
            </li>
          ))}
        </ul>
        {merging.error ? (
          <p className="text-destructive" role="alert">
            {merging.error.message}
          </p>
        ) : null}
        <div className="flex gap-px">
          <Button
            className={cn("flex-1", methods.length > 1 && "rounded-r-none")}
            disabled={!canSend}
            onClick={() => merging.mutate(method)}
          >
            {merging.isPending ? <Spinner /> : null}
            {mergeMethods[method]}
          </Button>
          {methods.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label="Choose how to merge"
                    className="rounded-l-none"
                    disabled={merging.isPending}
                    size="icon"
                  />
                }
              >
                <ChevronDown aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52 bg-popover">
                <DropdownMenuRadioGroup
                  onValueChange={(value) => setChosen(value as MergeMethod)}
                  value={method}
                >
                  {methods.map((id) => (
                    <DropdownMenuRadioItem closeOnSelect key={id} value={id}>
                      {mergeMethods[id]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        {pr.merging.canBypass && readiness !== "ready" ? (
          // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
          <label
            className={cn(
              "flex items-center gap-2.5 text-muted-foreground transition-colors duration-150",
              isBypassable
                ? "cursor-pointer hover:text-foreground"
                : "opacity-50"
            )}
          >
            <Checkbox
              // The label is the hit area, and its own would make this scroll.
              className="after:hidden"
              checked={bypasses}
              disabled={!isBypassable || merging.isPending}
              onCheckedChange={(checked) => setBypassing(checked === true)}
            />
            Use admin rights to bypass the rules
          </label>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

function ConditionIcon({ tone }: { tone: StepTone }) {
  const className = "size-4 shrink-0"
  if (tone === "waiting") return <WorkingRing className={className} />
  if (tone === "done") {
    return (
      <Check
        aria-label="Met"
        className={cn(className, "text-success")}
        role="img"
      />
    )
  }
  if (tone === "blocked") {
    return (
      <X
        aria-label="Not met"
        className={cn(className, "text-destructive")}
        role="img"
      />
    )
  }
  return (
    <Minus
      aria-hidden="true"
      className={cn(className, "text-muted-foreground")}
    />
  )
}
