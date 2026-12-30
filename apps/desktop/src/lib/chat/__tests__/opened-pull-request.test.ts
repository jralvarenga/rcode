import { expect, test } from "bun:test"

import { findOpenedPullRequest } from "@/lib/chat/opened-pull-request"
import type { ReplyPart } from "@/models/chat"

function command(subject: string, output: string | null): ReplyPart {
  const tool = {
    id: subject,
    kind: "command" as const,
    subject,
    status: "done" as const,
    output,
    diffs: [],
    parentId: null,
  }
  return { type: "tool", id: subject, tool, startedAt: 0 }
}

test("finds the pull request an agent opened, not one it only read about", () => {
  const link = "https://github.com/me/app/pull/12"
  const read = command("gh pr view 3", "https://github.com/me/app/pull/3")
  expect(findOpenedPullRequest([read])).toBeUndefined()
  expect(findOpenedPullRequest([command("gh pr create", null)])).toBeUndefined()
  const opened = command(
    'git push && gh pr create --title "x"',
    `Creating pull request…\n${link}\n`
  )
  expect(findOpenedPullRequest([opened, read])).toBe(link)
})

test("finds what each host's CLI printed when it opened one", () => {
  const gitlab = "https://gitlab.com/group/sub/app/-/merge_requests/4"
  const bitbucket = "https://bitbucket.org/team/app/pull-requests/9"
  const origin = "https://cursor.com/codebase/acme/app/pull/2"
  expect(
    findOpenedPullRequest([
      command("glab mr create --fill", `Creating merge request\n${gitlab}\n`),
    ])
  ).toBe(gitlab)
  expect(
    findOpenedPullRequest([
      command("bkt pr create --title x", `Created #9\n${bitbucket}/overview`),
    ])
  ).toBe(bitbucket)
  expect(
    findOpenedPullRequest([
      command(
        "origin pr create",
        "https://origin.cursor.com/acme/app/pull/2 opened"
      ),
    ])
  ).toBe(origin)
})

test("a link of another host than the command's doesn't count", () => {
  const other = command(
    "glab mr create --fill",
    "See https://github.com/me/app/pull/3 for the old one"
  )
  expect(findOpenedPullRequest([other])).toBeUndefined()
  const mentioned = command(
    "echo https://gitlab.com/g/app/-/merge_requests/1",
    "https://gitlab.com/g/app/-/merge_requests/1"
  )
  expect(findOpenedPullRequest([mentioned])).toBeUndefined()
})

test("finds the pull request az printed as JSON", () => {
  const output = JSON.stringify({
    pullRequestId: 7,
    url: "https://dev.azure.com/acme/_apis/git/repositories/1/pullRequests/7",
    repository: {
      webUrl: "https://dev.azure.com/acme/My%20Platform/_git/web",
    },
  })
  const opened = command(
    "az repos pr create --title x --detect false",
    `WARNING: something\n${output}`
  )
  expect(findOpenedPullRequest([opened])).toBe(
    "https://dev.azure.com/acme/My%20Platform/_git/web/pullrequest/7"
  )
  const elsewhere = command("gh pr create", output)
  expect(findOpenedPullRequest([elsewhere])).toBeUndefined()
  expect(
    findOpenedPullRequest([command("az repos pr create", "{ broken")])
  ).toBeUndefined()
})
