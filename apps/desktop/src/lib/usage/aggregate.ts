import type { Period, UsageMetric } from "@/lib/usage/preferences"
import type {
  TranscriptProvider,
  UsageReport,
  UsageRow,
} from "@/models/usage/report"

export type UsageTotals = Omit<
  UsageRow,
  "bucket" | "provider" | "model" | "sessions"
> & {
  sessions: Set<number>
}

export const providerPresentation = {
  openai: { label: "Codex", color: "var(--usage-codex)" },
  claude: { label: "Claude Code", color: "var(--usage-claude)" },
  grok: { label: "Grok Build", color: "var(--usage-grok)" },
} satisfies Record<TranscriptProvider, { label: string; color: string }>

const windowDays: Record<Period, number> = {
  "24h": 1,
  "7d": 7,
  "30d": 30,
  "90d": 90,
}

type UsageWindow = {
  since: number
  until: number
  resolution: "hour" | "day"
  timeZone: string
}

/** Uses a rolling 24 hours or the selected number of local calendar days including today. */
export function usageWindow(period: Period, now = new Date()): UsageWindow {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - windowDays[period] + 1)
  const until = now.getTime()
  return {
    since: period === "24h" ? until - 86_400_000 : start.getTime(),
    until: until + 1,
    resolution: period === "24h" ? "hour" : "day",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
}

/** Counts processed tokens once, with reasoning already included in output. */
export function processedTokens({
  input,
  cached,
  created,
  output,
}: UsageRow["tokens"]): number {
  return input + cached + created + output
}

/** Returns the selected metric, retaining the distinction between zero and unknown cost. */
export function metricValue(
  totals: UsageTotals,
  metric: UsageMetric
): number | null {
  return metric === "cost" ? totals.costUsd : processedTokens(totals.tokens)
}

function emptyTotals(): UsageTotals {
  return {
    tokens: { input: 0, cached: 0, created: 0, output: 0, reasoning: 0 },
    cost: { input: 0, cached: 0, created: 0, output: 0, unsplit: 0 },
    costUsd: null,
    cacheSavingsUsd: null,
    unpriced: false,
    sessions: new Set(),
  }
}

function addRow(total: UsageTotals, row: UsageRow): void {
  const { tokens, cost } = row
  total.tokens.input += tokens.input
  total.tokens.cached += tokens.cached
  total.tokens.created += tokens.created
  total.tokens.output += tokens.output
  total.tokens.reasoning += tokens.reasoning
  total.cost.input += cost.input
  total.cost.cached += cost.cached
  total.cost.created += cost.created
  total.cost.output += cost.output
  total.cost.unsplit += cost.unsplit
  if (row.costUsd !== null) total.costUsd = (total.costUsd ?? 0) + row.costUsd
  if (row.cacheSavingsUsd !== null) {
    total.cacheSavingsUsd = (total.cacheSavingsUsd ?? 0) + row.cacheSavingsUsd
  }
  total.unpriced ||= row.unpriced
  for (const session of row.sessions) total.sessions.add(session)
}

function addGroup<Key>(
  map: Map<Key, UsageTotals>,
  key: Key,
  row: UsageRow
): void {
  const totals = map.get(key) ?? emptyTotals()
  addRow(totals, row)
  map.set(key, totals)
}

type Group = {
  key: string
  label: string
  provider?: TranscriptProvider
  totals: UsageTotals
}

type ChartPoint = { bucket: string } & Record<TranscriptProvider, number>

type UsageOverview = {
  totals: UsageTotals
  providers: Array<{ provider: TranscriptProvider; totals: UsageTotals }>
  models: Group[]
  times: Group[]
  chart: ChartPoint[]
}

/** Applies provider visibility and groups the report for the overview, chart, and tables. */
export function aggregateUsage(
  report: UsageReport,
  hidden: readonly string[],
  metric: UsageMetric
): UsageOverview {
  const totals = emptyTotals()
  const providers = new Map<TranscriptProvider, UsageTotals>()
  const times = new Map<string, UsageTotals>()
  const models = new Map<string, Group>()
  const chart = new Map<string, ChartPoint>()
  for (const bucket of report.buckets)
    chart.set(bucket, { bucket, openai: 0, claude: 0, grok: 0 })
  for (const row of report.rows) {
    if (hidden.includes(row.provider)) continue
    addRow(totals, row)
    addGroup(providers, row.provider, row)
    addGroup(times, row.bucket, row)
    const key = JSON.stringify([row.provider, row.model])
    const model = models.get(key) ?? {
      key,
      label: row.model,
      provider: row.provider,
      totals: emptyTotals(),
    }
    addRow(model.totals, row)
    models.set(key, model)
    const point = chart.get(row.bucket)
    if (point) {
      point[row.provider] +=
        metric === "cost" ? (row.costUsd ?? 0) : processedTokens(row.tokens)
    }
  }
  function byValue(
    a: { totals: UsageTotals },
    b: { totals: UsageTotals }
  ): number {
    return (
      (metricValue(b.totals, metric) ?? -1) -
      (metricValue(a.totals, metric) ?? -1)
    )
  }
  return {
    totals,
    providers: [...providers]
      .map(([provider, value]) => ({ provider, totals: value }))
      .sort(byValue),
    models: [...models.values()].sort(byValue),
    times: report.buckets
      .flatMap((key) => {
        const value = times.get(key)
        return value ? [{ key, label: key, totals: value }] : []
      })
      .reverse(),
    chart: [...chart.values()],
  }
}
