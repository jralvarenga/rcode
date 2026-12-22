import { z } from "zod"

import { agentProviders } from "@/lib/agents/providers"
import type { AgentId } from "@/models/chat"

export const periods = {
  "24h": "Past 24h",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
} as const

export const metrics = {
  cost: "Cost",
  tokens: "Tokens",
  limits: "Limits",
} as const

const periodSchema = z.enum(["24h", "7d", "30d", "90d"])
const metricSchema = z.enum(["cost", "tokens", "limits"])
const preferenceSchema = z.object({
  period: periodSchema.catch("7d"),
  metric: metricSchema.catch("cost"),
  hidden: z.array(z.string()).catch([]),
})

export type Period = z.infer<typeof periodSchema>
export type Metric = z.infer<typeof metricSchema>
export type UsageMetric = Exclude<Metric, "limits">

export type Preferences = {
  period: Period
  metric: Metric
  hidden: AgentId[]
}

const storageKey = "rcode.usage"

function isAgentId(value: string): value is AgentId {
  return agentProviders.some(({ id }) => id === value)
}

/** Restores the selected view, window, and provider visibility. */
export function loadPreferences(): Preferences {
  try {
    const result = preferenceSchema.parse(
      JSON.parse(localStorage.getItem(storageKey) ?? "{}")
    )
    return { ...result, hidden: result.hidden.filter(isAgentId) }
  } catch {
    return { period: "7d", metric: "cost", hidden: [] }
  }
}

/** Stores usage controls across launches when local storage is available. */
export function savePreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences))
  } catch {
    // The dialog remains usable when storage is unavailable.
  }
}

/** Resolves a toggle selection without allowing the selected item to clear. */
export function selectPeriod(value: unknown, fallback: Period): Period {
  return periodSchema.safeParse(value).data ?? fallback
}

/** Resolves a metric toggle selection without allowing an empty selection. */
export function selectMetric(value: unknown, fallback: Metric): Metric {
  return metricSchema.safeParse(value).data ?? fallback
}
