import { expect, test } from "bun:test"

import {
  formatNumber,
  hostCommands,
  hostName,
  openOnHost,
  pullRequestTerm,
  pullRequestTitle,
  sentenceTerm,
  shortName,
} from "@/lib/pull-requests/hosts"

test("a branch can't run anything in the command it is in", () => {
  const { checks } = hostCommands({
    url: "https://gitlab.com/g/app/-/merge_requests/7",
    number: 7,
    headRef: "a;$(id)'b",
  })
  expect(checks).toBe("glab ci status --branch 'a;$(id)'\\''b' --repo g/app")
})

test("each host has its own name, term and numbers", () => {
  expect(hostName("gitlab")).toBe("GitLab")
  expect(openOnHost("bitbucket")).toBe("Open on Bitbucket")
  expect(pullRequestTerm("gitlab")).toBe("merge request")
  expect(pullRequestTerm("origin")).toBe("pull request")
  expect(sentenceTerm("gitlab")).toBe("Merge request")
  expect(formatNumber("gitlab", 12)).toBe("!12")
  expect(formatNumber("github", 12)).toBe("#12")
  expect(formatNumber(undefined, 3)).toBe("#3")
})

test("names come from the link", () => {
  expect(pullRequestTitle("https://gitlab.com/a/b/-/merge_requests/4", 4)).toBe(
    "Merge request !4"
  )
  expect(shortName("https://bitbucket.org/team/aui/pull-requests/9")).toBe(
    "aui #9"
  )
  expect(shortName("not a link")).toBe("Pull request")
})

test("agents read with the host's own CLI", () => {
  const pr = (url: string) => ({ url, number: 7, headRef: "feat" })
  expect(hostCommands(pr("https://github.com/me/app/pull/7")).view).toBe(
    "gh pr view 7 --repo me/app"
  )
  expect(
    hostCommands(pr("https://gitlab.com/g/sub/app/-/merge_requests/7")).diff
  ).toBe("glab mr diff 7 --repo g/sub/app")
  expect(
    hostCommands(pr("https://git.corp.dev/g/app/-/merge_requests/7")).view
  ).toBe("glab mr view 7 --repo https://git.corp.dev/g/app")
  expect(
    hostCommands(pr("https://bitbucket.org/team/app/pull-requests/7")).checks
  ).toBe("bkt pr checks 7 --workspace team --repo app")
  expect(
    hostCommands(pr("https://cursor.com/codebase/acme/app/pull/7")).diff
  ).toBe("origin pr diff 7 --repo acme/app")
})

test("Azure DevOps commands name the organization and never detect it", () => {
  const { view, checks, diff } = hostCommands({
    url: "https://dev.azure.com/acme/My%20Platform/_git/web/pullrequest/7",
    number: 7,
    headRef: "a;$(id)",
  })
  expect(view).toBe(
    "az repos pr show --id 7 --organization https://dev.azure.com/acme --detect false"
  )
  expect(checks).toStartWith("az repos pr policy list --id 7")
  expect(diff).toContain("origin/'a;$(id)'")
  expect(hostName("azure")).toBe("Azure DevOps")
})
