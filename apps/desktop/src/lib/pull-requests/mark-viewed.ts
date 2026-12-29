import { showError } from "@/lib/errors"
import { changePullRequest } from "@/lib/pull-requests/queries"
import {
  keepViewed,
  press,
  useViewedPresses,
} from "@/lib/pull-requests/viewed-files"
import type { PullRequestDetail } from "@/models/pull-request"

/**
 * Marks a file as viewed or not: on the host where it keeps them, at once on
 * the page and taken back if the host refuses, else on this computer. A file
 * past the ones the host lists is kept on both, since it never comes back.
 */
export async function setViewed(
  pr: Pick<PullRequestDetail, "url" | "supports" | "files">,
  path: string,
  on: boolean,
  revision: string | undefined
): Promise<void> {
  if (!pr.supports.viewedFiles) {
    keepViewed(pr.url, path, on ? (revision ?? "") : undefined)
    return
  }
  press(pr.url, path, on)
  try {
    await changePullRequest(pr.url, { kind: "viewed", path, on })
    if (!pr.files.some((file) => file.path === path)) {
      keepViewed(pr.url, path, on ? (revision ?? "") : undefined)
    }
  } catch (error) {
    showError(error, on ? "Couldn’t mark it as viewed" : "Couldn’t unmark it")
  } finally {
    // A later press of the same file is its own.
    if (useViewedPresses.getState().presses[pr.url]?.[path] === on) {
      press(pr.url, path, undefined)
    }
  }
}
