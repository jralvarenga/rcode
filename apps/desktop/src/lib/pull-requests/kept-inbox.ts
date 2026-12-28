import { z } from "zod"

import { legacyAccountKey } from "@/lib/pull-requests/accounts"
import {
  type PullRequestInbox,
  pullRequestInboxSchema,
} from "@/models/pull-request"

const KEY = "rcode-pull-request-list"
/** Everything kept in `localStorage` shares about 5 MB. */
const MAX_LENGTH = 1_000_000

const entrySchema = z.object({
  readAt: z.number(),
  inbox: pullRequestInboxSchema,
})

/** One list per account, by the account's key. */
const keptSchema = z.object({
  accounts: z.record(z.string(), z.unknown()),
})

/** How it was kept when only GitHub was read: one account's list. */
const legacySchema = entrySchema.extend({ account: z.string() })

export type KeptInbox = z.infer<typeof entrySchema>
export type KeptInboxes = Record<string, KeptInbox>

/**
 * Writes the lists down, without the descriptions when they take too much,
 * and with only `keep`'s when even that is too much.
 */
export function serializeInboxes(
  kept: KeptInboxes,
  keep: string,
  max = MAX_LENGTH
): string {
  const whole = JSON.stringify({ accounts: kept })
  if (whole.length <= max) return whole
  const noBodies = (key: string, value: unknown) =>
    key === "body" ? null : value
  const short = JSON.stringify({ accounts: kept }, noBodies)
  if (short.length <= max) return short
  const own = kept[keep]
  return JSON.stringify({ accounts: own ? { [keep]: own } : {} }, noBodies)
}

/**
 * Reads the kept lists. A list kept by an older rcode is GitHub's, and one
 * that doesn't read is dropped, alone.
 */
export function parseInboxes(text: string | null): KeptInboxes {
  if (!text) return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return {}
  }
  const legacy = legacySchema.safeParse(value)
  if (legacy.data) {
    const { account, ...entry } = legacy.data
    return { [legacyAccountKey(account)]: entry }
  }
  const kept = keptSchema.safeParse(value).data?.accounts ?? {}
  const found: KeptInboxes = {}
  for (const [key, entry] of Object.entries(kept)) {
    const { data } = entrySchema.safeParse(entry)
    if (data) found[key] = data
  }
  return found
}

// Each account's query reads it at once, so the same text is parsed once.
let lastRead: { text: string | null; kept: KeptInboxes } | undefined

function readAll(): KeptInboxes {
  try {
    const text = localStorage.getItem(KEY)
    if (lastRead?.text !== text) lastRead = { text, kept: parseInboxes(text) }
    return lastRead.kept
  } catch {
    return {}
  }
}

/** Keeps the last list an account read on this computer. */
export function keepInbox(account: string, inbox: PullRequestInbox): void {
  try {
    const kept = { ...readAll(), [account]: { readAt: Date.now(), inbox } }
    localStorage.setItem(KEY, serializeInboxes(kept, account))
  } catch {
    // Storage can be full or blocked; the next launch reads the hosts first.
  }
}

/** The last list this account read. Another account's never shows. */
export function readKeptInbox(
  account: string | undefined
): KeptInbox | undefined {
  if (account === undefined) return undefined
  return readAll()[account]
}
