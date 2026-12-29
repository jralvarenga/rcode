import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { LoadFailed } from "@/components/load-failed"
import { LogSteps } from "@/components/pull-requests/log-steps"
import { CheckIcon } from "@/components/pull-requests/status-icons"
import { useChecks } from "@/hooks/pull-requests/use-checks"
import { openLink } from "@/lib/external"
import { hasFailed } from "@/lib/pull-requests/check-logs"
import { openOnHost } from "@/lib/pull-requests/hosts"
import { readCheckLogs } from "@/lib/pull-requests/queries"
import { formatDuration } from "@/lib/pull-requests/readiness"
import type { PullRequestCheck, PullRequestDetail } from "@/models/pull-request"

interface Props {
  pr: PullRequestDetail
  /** The check whose log shows, while the dialog is open. */
  check: PullRequestCheck | undefined
  onClose: () => void
}

/**
 * A failed check's log, read inside rcode and cut to its failed steps, its
 * error lines and its end. From here it goes to the pull request's agent, or
 * runs again.
 */
export function CheckLogDialog({ pr, check, onClose }: Props) {
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(check)
  if (check && check !== last) setLast(check)
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      open={check !== undefined}
    >
      <DialogContent className="flex max-h-[min(44rem,calc(100vh-4rem))] flex-col gap-0 overflow-hidden rounded-2xl p-0 motion-reduce:animate-none sm:max-w-3xl">
        {last ? (
          <CheckLog
            check={last}
            key={`${pr.headSha}/${last.name}`}
            onClose={onClose}
            pr={pr}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CheckLog({
  pr,
  check,
  onClose,
}: {
  pr: PullRequestDetail
  check: PullRequestCheck
  onClose: () => void
}) {
  const { canRerun, rerun, rerunning, fix, reading } = useChecks(pr)
  // Logs are the CI's text: kept in memory a minute, never saved.
  const logs = useQuery({
    queryKey: ["check-log", pr.url, pr.headSha, check.name],
    queryFn: () => readCheckLogs(pr.url, check.name),
    gcTime: 60_000,
    staleTime: 60_000,
    retry: false,
    meta: { errorTitle: "Couldn’t read the log" },
  })
  const log = logs.data?.[0]
  const isRunning = rerunning !== undefined
  const isReading = reading !== undefined
  const duration = formatDuration(check.startedAt, check.completedAt)
  const [failedStep] = log?.failedSteps ?? []

  return (
    <>
      <div className="flex items-start gap-3 py-5 pr-14 pl-6">
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
          <CheckIcon status={check.status} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="truncate text-base">{check.name}</DialogTitle>
          <DialogDescription>
            {[
              failedStep
                ? `Failed at “${failedStep.replace(/^Run /, "")}”`
                : check.workflow,
              duration && `ran for ${duration}`,
            ]
              .filter(Boolean)
              .join(", ")}
          </DialogDescription>
        </div>
      </div>

      <div className="flex min-h-40 flex-1 flex-col overflow-hidden border-y bg-muted/40">
        {logs.isPending ? (
          <div
            aria-label="Reading the log"
            className="flex flex-col gap-3 px-6 py-5"
            role="status"
          >
            {[80, 64, 92, 48, 72, 56].map((width) => (
              <Skeleton
                className="h-3.5"
                key={width}
                style={{ width: `${width}%` }}
              />
            ))}
          </div>
        ) : logs.isError ? (
          <LoadFailed
            className="px-6 py-5"
            refetch={logs.refetch}
            title="Couldn’t read the log"
          >
            The log isn’t available right now.
          </LoadFailed>
        ) : log?.log ? (
          <LogSteps isCut={log.isCut} log={log.log} />
        ) : (
          <p className="px-6 py-5 text-muted-foreground">
            {log?.detail ?? "This check has no log."}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 px-6 py-4">
        {check.url ? (
          <Button
            className="px-0 text-muted-foreground hover:text-foreground hover:no-underline"
            onClick={() => check.url && openLink(check.url)}
            variant="link"
          >
            {openOnHost(pr.host)}
          </Button>
        ) : null}
        {log?.log && log.detail ? (
          <p className="min-w-0 text-muted-foreground">{log.detail}</p>
        ) : null}
        <div className="ml-auto flex gap-2">
          {canRerun && check.hasLog && hasFailed(check) ? (
            <Button
              disabled={isRunning}
              onClick={() => rerun(check.name)}
              variant="outline"
            >
              {isRunning ? <Spinner /> : null}
              Re-run
            </Button>
          ) : null}
          {hasFailed(check) ? (
            <Button
              disabled={isReading}
              onClick={async () => {
                await fix(check.name, logs.data)
                onClose()
              }}
            >
              {isReading ? <Spinner /> : null}
              Fix with an agent
            </Button>
          ) : null}
        </div>
      </div>
    </>
  )
}
