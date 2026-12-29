import { z } from "zod"

import { type IssueInbox, issueInboxSchema } from "@/models/issue"

const PREFIX = "rcode-issue-list:"
/** Everything kept in `localStorage` shares about 5 MB. */
const MAX_LENGTH = 300_000

const entrySchema = z.object({ readAt: z.number(), inbox: issueInboxSchema })

type KeptInbox = z.infer<typeof entrySchema>

/** Keeps the last list an account read on this computer. */
export function keepIssueInbox(account: string, inbox: IssueInbox): void {
  try {
    const text = JSON.stringify({ readAt: Date.now(), inbox })
    if (text.length <= MAX_LENGTH) localStorage.setItem(PREFIX + account, text)
    else localStorage.removeItem(PREFIX + account)
  } catch {
    // Storage can be full or blocked; the next launch asks the tracker first.
  }
}

/** The last list this account read. Another account's never shows. */
export function readKeptIssueInbox(
  account: string | undefined
): KeptInbox | undefined {
  if (account === undefined) return undefined
  try {
    const text = localStorage.getItem(PREFIX + account)
    return text ? entrySchema.safeParse(JSON.parse(text)).data : undefined
  } catch {
    return undefined
  }
}

/** Drops an account's list, once it's disconnected. */
export function dropKeptIssueInbox(account: string): void {
  try {
    localStorage.removeItem(PREFIX + account)
  } catch {
    // Without storage there is nothing to drop.
  }
}
