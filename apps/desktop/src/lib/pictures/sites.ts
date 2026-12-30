import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { readIssueUrl } from "@/lib/issues/links"
import type { TrackerId } from "@/models/issue"

/** Where a page is, among the hosts whose pictures rcode can read. */
export function pictureSite(page: string): TrackerId | undefined {
  const host = readPullRequestUrl(page)?.host ?? readIssueUrl(page)?.tracker
  return host === "github" ||
    host === "gitlab" ||
    host === "linear" ||
    host === "clickup"
    ? host
    : undefined
}

/** Whether rcode can send pictures to a host. ClickUp has no way to use them. */
export function takesPictures(host: string | null | undefined): boolean {
  return host === "github" || host === "gitlab" || host === "linear"
}

/** Whether what is written on a page can have pictures. */
export function pageTakesPictures(page: string): boolean {
  return takesPictures(pictureSite(page))
}

/** Where a new issue's pictures go, as a link rcode can read. */
export function newIssuePage(
  { tracker, host }: { tracker: TrackerId; host: string },
  place: string
): string {
  return tracker === "linear" ? `https://${host}` : `https://${host}/${place}`
}
