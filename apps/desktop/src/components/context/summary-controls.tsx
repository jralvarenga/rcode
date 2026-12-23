import { Button } from "@repo/ui/components/button"
import type { z } from "zod"

import {
  stopSummarizing,
  summarizePast,
  type summaryRefSchema,
  useSummaryProgress,
} from "@/lib/context/summarize"

interface Props {
  mapId: string
  pending?: z.infer<typeof summaryRefSchema>[]
}

/** Shows the selected map's explicit backfill action and progress. */
export function SummaryControls({ mapId, pending = [] }: Props) {
  const progress = useSummaryProgress(({ backfill }) => backfill)
  const current = progress?.mapId === mapId ? progress : undefined
  if (!pending.length && !current?.running) return null
  return (
    <div className="flex shrink-0 items-center gap-2 px-5 pb-2 text-sm text-muted-foreground">
      <p role="status">
        {current?.running
          ? `Processed ${current.done} of ${current.total} past requests.`
          : `${pending.length} past ${pending.length === 1 ? "request has" : "requests have"} no summary.`}
        {!!current?.failed && ` ${current.failed} could not be summarized.`}
      </p>
      {current?.running ? (
        <Button onClick={stopSummarizing} size="xs" variant="outline">
          Stop
        </Button>
      ) : (
        <Button
          disabled={progress?.running}
          onClick={() => void summarizePast(mapId, pending)}
          size="xs"
          variant="outline"
        >
          Summarize
        </Button>
      )}
    </div>
  )
}
