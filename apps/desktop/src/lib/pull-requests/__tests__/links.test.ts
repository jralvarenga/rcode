import { expect, test } from "bun:test"

import {
  pullRequestLink,
  pullRequestUrl,
  pullRequestUrlOf,
} from "@/lib/pull-requests/links"

test("GitHub keeps its address of before", () => {
  const url = "https://github.com/me/app/pull/7"
  const link = pullRequestLink(url)
  expect(link).toEqual({
    to: "/pull-requests/$owner/$repo/$number",
    params: { owner: "me", repo: "app", number: "7" },
  })
  expect(pullRequestUrl({ owner: "me", repo: "app", number: "7" })).toBe(url)
})

test("the other hosts' addresses go there and back", () => {
  for (const url of [
    "https://gitlab.com/group/sub/app/-/merge_requests/12",
    "https://git.corp.dev/group/app/-/merge_requests/3",
    "https://bitbucket.org/team/app/pull-requests/9",
    "https://cursor.com/codebase/acme/app/pull/2",
  ]) {
    const link = pullRequestLink(url)
    expect(link.to).toBe("/pull-requests/$")
    if (link.to !== "/pull-requests/$") continue
    expect(link.params._splat).toBe(url.slice("https://".length))
    expect(pullRequestUrlOf(link.params._splat)).toBe(url)
  }
})

test("an address that isn't another host's pull request shows nothing", () => {
  expect(pullRequestUrlOf(undefined)).toBeUndefined()
  expect(pullRequestUrlOf("github.com/me/app/pull/7")).toBeUndefined()
  expect(pullRequestUrlOf("evil.dev:8443/a/b/-/merge_requests/1")).toBe(
    undefined
  )
  expect(pullRequestUrl({ owner: "..", repo: "app", number: "7" })).toBe(
    undefined
  )
})

test("an Azure DevOps address keeps its spaces, even when the router decoded them", () => {
  const url = "https://dev.azure.com/acme/My%20Platform/_git/web/pullrequest/7"
  const link = pullRequestLink(url)
  expect(link.to).toBe("/pull-requests/$")
  if (link.to !== "/pull-requests/$") return
  expect(pullRequestUrlOf(link.params._splat)).toBe(url)
  expect(
    pullRequestUrlOf("dev.azure.com/acme/My Platform/_git/web/pullrequest/7")
  ).toBe(url)
})
