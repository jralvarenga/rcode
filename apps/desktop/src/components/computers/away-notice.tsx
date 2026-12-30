import { Button } from "@repo/ui/components/button"
import { Monitor } from "lucide-react"

import { ErrorDetails } from "@/components/error-details"
import { useOpenComputer } from "@/hooks/computers/use-computers"
import { useHost } from "@/lib/host/host"
import type { AwayTask } from "@/models/computer"

interface Props {
  chatId: string
  away: AwayTask
}

/** Says which computer a task's agent works on, above the composer. */
export function AwayNotice({ chatId, away }: Props) {
  const { computer, problem } = away
  const open = useOpenComputer()
  const canOpen = useHost((state) => !state.computer)
  return (
    <section
      aria-label="Where it works"
      className="flex min-h-9 items-center gap-2 rounded-xl bg-muted/60 py-1 pr-1 pl-3 text-sm"
    >
      <Monitor
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <p className="min-w-0 flex-1 truncate" role="status">
        Works on {computer.name}
        {problem && (
          <span className="text-muted-foreground"> · Not brought here yet</span>
        )}
      </p>
      {problem && (
        <ErrorDetails
          message={problem}
          title="Couldn’t bring its commits here"
        />
      )}
      {canOpen && (
        <Button
          disabled={open.isPending}
          onClick={() => open.mutate([computer, `/chats/${chatId}`])}
          size="xs"
          variant="ghost"
        >
          Open there
        </Button>
      )}
    </section>
  )
}
