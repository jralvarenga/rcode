import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { useState } from "react"
import { TextMorph } from "torph/react"
import { AgentIcon } from "@/components/agent-icon"
import {
  processedTokens,
  providerPresentation,
  type UsageTotals,
} from "@/lib/usage/aggregate"
import { formatBucket, formatUsage } from "@/lib/usage/format"
import type { TranscriptProvider } from "@/models/usage/report"

interface Props {
  models: Array<{
    key: string
    label: string
    provider?: TranscriptProvider
    totals: UsageTotals
  }>
  times: Array<{ key: string; label: string; totals: UsageTotals }>
  hourly: boolean
}

/** Displays the model or time breakdown for the active providers. */
export function UsageBreakdown({ models, times, hourly }: Props) {
  const [view, setView] = useState<"model" | "time">("model")
  const timeLabel = hourly ? "Hour" : "Day"
  const rows =
    view === "model"
      ? models
      : times.map((row) => ({ ...row, provider: undefined }))

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">Breakdown</h2>
        <ToggleGroup
          aria-label="Breakdown grouping"
          deselectable={false}
          onValueChange={([value]) => {
            if (value === "model" || value === "time") setView(value)
          }}
          size="sm"
          spacing={0}
          value={[view]}
          variant="outline"
        >
          <ToggleGroupItem value="model">Model</ToggleGroupItem>
          <ToggleGroupItem value="time">{timeLabel}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="overflow-hidden rounded-xl border border-border">
        <Table aria-label="Usage breakdown" className="table-fixed">
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="w-2/5">
                {view === "model" ? "Model" : timeLabel}
              </TableHead>
              <TableHead className="text-right">Sessions</TableHead>
              <TableHead className="text-right">Tokens</TableHead>
              <TableHead className="text-right">API estimate</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ key, label, provider, totals }) => {
              return (
                <TableRow key={key}>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-2">
                      {provider && (
                        <AgentIcon
                          agent={provider}
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      )}
                      <span
                        className="truncate"
                        title={
                          provider
                            ? `${providerPresentation[provider].label} · ${label}`
                            : undefined
                        }
                      >
                        {view === "model" ? label : formatBucket(label, hourly)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    <TextMorph>
                      {totals.sessions.size.toLocaleString()}
                    </TextMorph>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    <TextMorph>
                      {formatUsage(processedTokens(totals.tokens), "tokens")}
                    </TextMorph>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    <TextMorph>{formatUsage(totals.costUsd, "cost")}</TextMorph>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  )
}
