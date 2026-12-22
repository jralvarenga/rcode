import { describe, expect, test } from "bun:test"

import {
  aggregateUsage,
  processedTokens,
  usageWindow,
} from "@/lib/usage/aggregate"
import type { UsageReport, UsageRow } from "@/models/usage/report"

function row(overrides: Partial<UsageRow> = {}): UsageRow {
  return {
    bucket: "2026-12-01",
    provider: "openai",
    model: "model",
    tokens: { input: 100, cached: 55, created: 10, output: 50, reasoning: 25 },
    cost: { input: 1, cached: 0, created: 0, output: 0, unsplit: 0 },
    costUsd: 1,
    cacheSavingsUsd: 0.25,
    sessions: [0],
    unpriced: false,
    ...overrides,
  }
}

describe("usage aggregation", () => {
  test("counts a session once across bucket and model rows", () => {
    const report: UsageReport = {
      buckets: ["2026-12-01", "2026-12-02", "2026-12-03"],
      rows: [
        row(),
        row({ bucket: "2026-12-02", model: "other", sessions: [0, 1] }),
      ],
    }
    const result = aggregateUsage(report, [], "tokens")
    expect(result.totals.sessions.size).toBe(2)
    expect(processedTokens(result.totals.tokens)).toBe(430)
    expect(result.totals.cacheSavingsUsd).toBe(0.5)
    expect(result.providers[0]?.totals.sessions.size).toBe(2)
    expect(result.times.map(({ key }) => key)).toEqual([
      "2026-12-02",
      "2026-12-01",
    ])
    expect(result.chart.map(({ openai }) => openai)).toEqual([215, 215, 0])
  })

  test("excludes hidden providers and keeps an absent price distinct from free", () => {
    const result = aggregateUsage(
      {
        buckets: ["2026-12-01"],
        rows: [
          row(),
          row({
            provider: "claude",
            sessions: [1],
            costUsd: null,
            unpriced: true,
          }),
          row({ provider: "grok", sessions: [2], costUsd: 0 }),
        ],
      },
      ["openai"],
      "cost"
    )
    expect(result.totals.costUsd).toBe(0)
    expect(result.totals.unpriced).toBe(true)
    expect(
      result.models.map(({ provider, totals }) => [provider, totals.costUsd])
    ).toEqual([
      ["grok", 0],
      ["claude", null],
    ])
    expect(result.chart[0]?.openai).toBe(0)
  })

  test("uses elapsed time for the hourly view and local midnight for the daily view", () => {
    const now = new Date(2026, 11, 22, 14, 30)
    const hourly = usageWindow("24h", now)
    expect(hourly.resolution).toBe("hour")
    expect(now.getTime() - hourly.since).toBe(86_400_000)
    const daily = usageWindow("7d", now)
    expect(daily.resolution).toBe("day")
    expect(daily.since).toBe(new Date(2026, 11, 16).getTime())
  })
})
