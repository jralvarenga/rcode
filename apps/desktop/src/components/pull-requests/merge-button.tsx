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
import { formatNumber, hostName } from "@/lib/pull-requests/hosts"
import {
  autoMergeWords,
  autoMethods,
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
  unverified: {
    dot: "bg-muted-foreground",
    title: "The server decides",
    icon: CircleDashed,
  },
  auto: {
    dot: "bg-working",
    title: "Auto-merge is on",
    icon: CircleDashed,
  },
} satisfies Record<MergeReadiness | "auto", unknown>

/**
 * Says what the merge still needs, and merges it on its host. Until the rules
 * are met, it turns auto-merge on where the host has it, and off again.
 */
export function MergeButton({ pr }: { pr: PullRequestDetail }) {
  const { methods, defaultMethod, canMerge, autoMerge } = pr.merging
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
    meta: { errorTitle: `Couldn’t merge ${formatNumber(pr.host, pr.number)}` },
  })
  const auto = useMutation({
    mutationFn: (method: MergeMethod | null) =>
      changePullRequest(
        pr.url,
        method
          ? { kind: "autoMerge", on: true, method, commit: pr.headSha }
          : { kind: "autoMerge", on: false }
      ),
    meta: { errorTitle: "Couldn’t change auto-merge" },
  })
  const isOpen = pr.state === "open" || pr.state === "draft"
  const method =
    (chosen && methods.includes(chosen) ? chosen : undefined) ??
    (defaultMethod && methods.includes(defaultMethod)
      ? defaultMethod
      : methods[0])
  const canCancel = autoMerge !== null && pr.merging.canCancelAutoMerge
  if (!isOpen || (!canMerge && !canCancel) || !method) return null

  const readiness = mergeReadiness(pr)
  const { dot, title, icon: Icon } = looks[autoMerge ? "auto" : readiness]
  const isBypassable = canBypass(pr)
  const bypasses = isBypassing && isBypassable
  // Ready, it merges now. Otherwise the host can merge it once it is.
  const offersAuto =
    autoMerge === null &&
    readiness !== "ready" &&
    readiness !== "unverified" &&
    !bypasses &&
    pr.supports.autoMerge &&
    pr.merging.canAutoMerge
  const isBusy = merging.isPending || auto.isPending
  // When the server decides, it refuses a merge its rules don't allow.
  const canSend =
    !isBusy &&
    (readiness === "ready" ||
      readiness === "unverified" ||
      bypasses ||
      offersAuto)

  return (
    <Popover
      onOpenChange={(next) => {
        // Going past the rules is chosen again every time.
        if (next) setBypassing(false)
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
      <PopoverContent align="end" className="w-88 gap-4" sideOffset={8}>
        <h3 className="flex items-center gap-2.5 font-medium">
          <Icon aria-hidden="true" className="size-4" />
          {title}
        </h3>
        {autoMerge ? (
          <p className="text-muted-foreground">
            {autoMergeWords(autoMerge.method, autoMerge.by?.login)}
          </p>
        ) : null}
        <ul className="flex flex-col gap-3">
          {mergeConditions(pr).map(({ tone, label }) => (
            <li className="flex items-center gap-2.5" key={label}>
              <ConditionIcon tone={tone} />
              <span className="min-w-0">{label}</span>
            </li>
          ))}
        </ul>
        {autoMerge ? (
          canCancel ? (
            <Button
              disabled={isBusy}
              onClick={() => auto.mutate(null)}
              variant="outline"
            >
              {auto.isPending ? <Spinner /> : null}
              Turn off auto-merge
            </Button>
          ) : null
        ) : (
          <div className="flex gap-px">
            <Button
              className={cn("flex-1", methods.length > 1 && "rounded-r-none")}
              disabled={!canSend}
              onClick={() =>
                offersAuto ? auto.mutate(method) : merging.mutate(method)
              }
            >
              {isBusy ? <Spinner /> : null}
              {offersAuto ? autoMethods[method] : mergeMethods[method]}
            </Button>
            {methods.length > 1 ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      aria-label="Choose how to merge"
                      className="rounded-l-none"
                      disabled={isBusy}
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
                    {methods.map((id) => (
                      <DropdownMenuRadioItem closeOnSelect key={id} value={id}>
                        {offersAuto ? autoMethods[id] : mergeMethods[id]}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        )}
        {offersAuto ? (
          <p className="-mt-1 text-xs text-muted-foreground">
            {hostName(pr.host)} merges it on its own once the conditions are
            met.
          </p>
        ) : null}
        {pr.merging.canBypass && readiness !== "ready" && !autoMerge ? (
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
