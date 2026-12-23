import { z } from "zod"

import {
  type PullRequestInbox,
  pullRequestInboxSchema,
} from "@/models/pull-request"

const KEY = "rcode-pull-request-list"
/** Everything kept in `localStorage` shares about 5 MB. */
const MAX_LENGTH = 1_000_000

const keptSchema = z.object({
  account: z.string(),
  readAt: z.number(),
  inbox: pullRequestInboxSchema,
})

export type KeptInbox = z.infer<typeof keptSchema>

/** Writes the list down, without the descriptions when they take too much. */
export function serializeInbox(kept: KeptInbox, max = MAX_LENGTH): string {
  const whole = JSON.stringify(kept)
  if (whole.length <= max) return whole
  return JSON.stringify(kept, (key, value) => (key === "body" ? null : value))
}

export function parseInbox(
  text: string | null,
  account: string
): KeptInbox | undefined {
  if (!text) return undefined
  try {
    const { data } = keptSchema.safeParse(JSON.parse(text))
    return data?.account === account ? data : undefined
  } catch {
    return undefined
  }
}

/** Keeps the last list read on this computer, only for its account. */
export function keepInbox(account: string, inbox: PullRequestInbox): void {
  try {
    const kept = { account, readAt: Date.now(), inbox }
    localStorage.setItem(KEY, serializeInbox(kept))
  } catch {
    // Storage can be full or blocked; the next launch reads GitHub first.
  }
}

/** The last list this account read. Another account's is thrown away. */
export function readKeptInbox(
  account: string | undefined
): KeptInbox | undefined {
  if (account === undefined) return undefined
  try {
    const text = localStorage.getItem(KEY)
    const kept = parseInbox(text, account)
    if (text && !kept) localStorage.removeItem(KEY)
    return kept
  } catch {
    return undefined
  }
}
