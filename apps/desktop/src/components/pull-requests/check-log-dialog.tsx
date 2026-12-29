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
import { ArrowUpRight, RotateCw, Sparkles } from "lucide-react"
import { useCallback, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { CheckIcon } from "@/components/pull-requests/status-icons"
import { useChecks } from "@/hooks/pull-requests/use-checks"
import { openLink } from "@/lib/external"
import { hasFailed } from "@/lib/pull-requests/check-logs"
import { openOnHost } from "@/lib/pull-requests/hosts"
import { readCheckLogs } from "@/lib/pull-requests/queries"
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
      <DialogContent className="flex max-h-[min(44rem,calc(100vh-4rem))] flex-col gap-4 motion-reduce:animate-none sm:max-w-3xl">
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
  // The end of a log says why it failed, so it opens there.
  const showEnd = useCallback((node: HTMLPreElement | null) => {
    if (node) node.scrollTop = node.scrollHeight
  }, [])

  return (
    <>
      <div className="flex flex-col gap-1.5 pr-8">
        <DialogTitle className="flex min-w-0 items-center gap-2">
          <CheckIcon status={check.status} />
          <span className="truncate">{check.name}</span>
        </DialogTitle>
        <DialogDescription>
          {check.workflow ? `${check.workflow} · ` : null}
          {log?.failedSteps.length
            ? `Failed at ${log.failedSteps.join(", ")}`
            : hasFailed(check)
              ? "Its error lines and its last lines"
              : "Its last lines"}
        </DialogDescription>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-muted/40">
        {logs.isPending ? (
          <div
            aria-label="Reading the log"
            className="flex flex-col gap-2 p-3"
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
            className="p-3"
            refetch={logs.refetch}
            title="Couldn’t read the log"
          >
            The log isn’t available right now.
          </LoadFailed>
        ) : log?.log ? (
          <pre
            className="min-h-0 flex-1 scroll-fade overflow-auto p-3 font-mono text-xs leading-5 whitespace-pre text-foreground/90"
            ref={showEnd}
          >
            {log.isCut ? (
              <span className="text-muted-foreground">
                {"… earlier lines left out\n"}
              </span>
            ) : null}
            {log.log}
          </pre>
        ) : (
          <p className="p-3 text-sm text-muted-foreground">
            {log?.detail ?? "This check has no log."}
          </p>
        )}
      </div>
      {log?.log && log.detail ? (
        <p className="text-xs text-muted-foreground">{log.detail}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {check.url ? (
          <Button
            onClick={() => check.url && openLink(check.url)}
            size="sm"
            variant="ghost"
          >
            {openOnHost(pr.host)}
            <ArrowUpRight aria-hidden="true" />
          </Button>
        ) : null}
        <div className="ml-auto flex gap-2">
          {canRerun && check.hasLog && hasFailed(check) ? (
            <Button
              disabled={isRunning}
              onClick={() => rerun(check.name)}
              size="sm"
              variant="outline"
            >
              {isRunning ? <Spinner /> : <RotateCw aria-hidden="true" />}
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
              size="sm"
            >
              {isReading ? <Spinner /> : <Sparkles aria-hidden="true" />}
              Fix with an agent
            </Button>
          ) : null}
        </div>
      </div>
    </>
  )
}
