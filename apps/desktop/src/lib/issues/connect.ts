import type { TrackerId } from "@/models/issue"

/** A tracker without a CLI, which rcode reads with a key the person makes. */
export type KeyedTracker = {
  id: Extract<TrackerId, "linear" | "jira" | "clickup">
  /** What its key is called there. */
  keyName: string
  placeholder: string
  /** Where a key is made. */
  keyUrl: string
  /** How to get to it. */
  hint: string
  /** Whether it also needs the site and the email of the account. */
  hasSite: boolean
}

export const keyedTrackers: readonly KeyedTracker[] = [
  {
    id: "linear",
    keyName: "Personal API key",
    placeholder: "lin_api_…",
    keyUrl: "https://linear.app/settings/account/security",
    hint: "Made in Linear under Settings → Security & access. It needs to read and write.",
    hasSite: false,
  },
  {
    id: "jira",
    keyName: "API token",
    placeholder: "ATATT…",
    keyUrl: "https://id.atlassian.com/manage-profile/security/api-tokens",
    hint: "Made in your Atlassian account, for Jira Cloud. Use one without scopes.",
    hasSite: true,
  },
  {
    id: "clickup",
    keyName: "Personal API token",
    placeholder: "pk_…",
    keyUrl: "https://app.clickup.com/settings/apps",
    hint: "Made in ClickUp under Settings → Apps.",
    hasSite: false,
  },
]
