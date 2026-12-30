import type { z } from "zod"

import type { usageLimitSchema } from "@/models/agents/usage"
import type { AgentId } from "@/models/chat"
import type { usageReportSchema } from "@/models/usage/report"

import { now } from "./projects"
import { random } from "./random"

const HOUR = 3_600_000

const limit = (windowMinutes: number, usedPercent: number, hours: number) => ({
  scope: null,
  windowMinutes,
  usedPercent,
  resetsAt: new Date(now + hours * HOUR).toISOString(),
})

export const limits: Partial<
  Record<AgentId, z.input<typeof usageLimitSchema>[]>
> = {
  claude: [limit(300, 38, 2.4), limit(10_080, 52, 71)],
  openai: [limit(300, 44, 1.7), limit(10_080, 61, 98)],
  grok: [limit(10_080, 24, 120)],
}

const daily = [
  { provider: "claude", model: "claude-opus-5-6", share: 1, price: 1.1 },
  { provider: "openai", model: "gpt-6.2-sol", share: 0.6, price: 0.8 },
  { provider: "grok", model: "grok-4.7", share: 0.3, price: 0.5 },
] as const

/** Names an hour or a day in local time, as the desktop side does. */
function bucketAt(time: number, isHourly: boolean): string {
  const minutes = -new Date(time).getTimezoneOffset()
  const text = new Date(time + minutes * 60_000).toISOString()
  if (!isHourly) return text.slice(0, 10)
  const offset = new Date(Math.abs(minutes) * 60_000).toISOString()
  const sign = minutes < 0 ? "-" : "+"
  return `${text.slice(0, 13)}:00${sign}${offset.slice(11, 16)}`
}

/** Makes up the tokens of each hour or day the Usage dialog asks for. */
export function usageReport(window: {
  since: number
  until: number
  resolution: "hour" | "day"
}): z.input<typeof usageReportSchema> {
  const isHourly = window.resolution === "hour"
  const step = isHourly ? HOUR : 24 * HOUR
  const next = random(41)
  const buckets: string[] = []
  for (let time = window.since; time < window.until; time += step) {
    buckets.push(bucketAt(time, isHourly))
  }
  const size = isHourly ? 0.1 : 1
  const rows = buckets.flatMap((bucket, index) =>
    daily.map(({ provider, model, share, price }) => {
      const amount = size * share * (0.25 + next())
      const cost = {
        input: 1.4 * amount * price,
        cached: 2.1 * amount * price,
        created: 1.2 * amount * price,
        output: 3.2 * amount * price,
        unsplit: 0,
      }
      return {
        bucket,
        provider,
        model,
        tokens: {
          input: Math.round(210_000 * amount),
          cached: Math.round(5_200_000 * amount),
          created: Math.round(310_000 * amount),
          output: Math.round(96_000 * amount),
          reasoning: Math.round(31_000 * amount),
        },
        cost,
        costUsd: cost.input + cost.cached + cost.created + cost.output,
        cacheSavingsUsd: 9 * amount * price,
        unpriced: false,
        sessions: [index],
      }
    })
  )
  return { buckets, rows }
}
