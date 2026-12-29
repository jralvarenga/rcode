import { readIssueUrl } from "@/lib/issues/links"
import type { IssueAccount } from "@/models/issue"

/** What an account's data is kept under, so another's never shows. */
export function issueAccountKey(account: IssueAccount): string {
  return `${account.tracker}:${account.host}:${account.login}`
}

/** The account that reads an issue, from its link. */
export function issueAccountOf(
  accounts: readonly IssueAccount[],
  url: string | undefined
): IssueAccount | undefined {
  const address = url ? readIssueUrl(url) : undefined
  return (
    address &&
    accounts.find(
      ({ tracker, host }) =>
        tracker === address.tracker && host === address.host
    )
  )
}
