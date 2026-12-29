import { useMutation } from "@tanstack/react-query"
import { useState } from "react"

import { useAskAgent } from "@/hooks/pull-requests/use-ask-agent"
import { showError } from "@/lib/errors"
import { formatCheckLogs } from "@/lib/pull-requests/check-logs"
import { changePullRequest, readCheckLogs } from "@/lib/pull-requests/queries"
import type { CheckLog, PullRequestDetail } from "@/models/pull-request"

interface Checks {
  /** Whether this account may run its checks again on this host. */
  canRerun: boolean
  /** Runs the failed checks again, or the one named. */
  rerun: (check?: string) => void
  /** The check that runs again now, or `""` for all the failed ones. */
  rerunning: string | undefined
  /**
   * Asks the pull request's agent to fix the failed checks, with their logs
   * where the host has them, or the one named. Logs read already go as they are.
   */
  fix: (check?: string, read?: CheckLog[]) => Promise<void>
  /** The check whose logs are read for `fix`, `""` for all of them. */
  reading: string | undefined
}

/** Runs a pull request's checks again, and hands their logs to an agent. */
export function useChecks(pr: PullRequestDetail): Checks {
  const { ask } = useAskAgent(pr)
  const [reading, setReading] = useState<string>()
  const rerunning = useMutation({
    mutationFn: (check?: string) =>
      changePullRequest(pr.url, { kind: "rerun", check }),
    meta: { errorTitle: "Couldn’t run the checks again" },
  })

  async function fix(check?: string, read?: CheckLog[]): Promise<void> {
    if (read) {
      ask("fixChecks", formatCheckLogs(read))
      return
    }
    if (!pr.supports.checkLogs) {
      ask("fixChecks")
      return
    }
    setReading(check ?? "")
    try {
      const logs = await readCheckLogs(pr.url, check)
      ask("fixChecks", formatCheckLogs(logs))
    } catch (error) {
      // The agent can still read them itself.
      showError(error, "Couldn’t read the logs")
      ask("fixChecks")
    } finally {
      setReading(undefined)
    }
  }

  const isOpen = pr.state === "open" || pr.state === "draft"
  return {
    canRerun: pr.supports.rerun && pr.canRerun && isOpen,
    rerun: (check) => rerunning.mutate(check),
    rerunning: rerunning.isPending ? (rerunning.variables ?? "") : undefined,
    fix,
    reading,
  }
}
