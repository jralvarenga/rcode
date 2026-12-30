import { expect, test } from "bun:test"

import { rememberReviewServers, sameServer } from "@/lib/accounts/self-hosted"
import { findOpenedPullRequest } from "@/lib/chat/opened-pull-request"
import {
  readPullRequestUrl,
  readSelfHostedPullRequest,
} from "@/lib/chat/pull-request-links"
import { describeWebLink } from "@/lib/chat/web-links"
import { accountFor, pullRequestAccounts } from "@/lib/pull-requests/accounts"
import { hostCommands } from "@/lib/pull-requests/hosts"
import type { HostStatus } from "@/models/accounts/connection"
import type { ReplyPart } from "@/models/chat"

test("reads Forgejo and Gitea links with the server's port and subpath", () => {
  expect(
    readSelfHostedPullRequest(
      "https://code.example:8443/forge/team/app/pulls/17/files"
    )
  ).toEqual({
    host: "forgejo",
    hostname: "code.example",
    server: "https://code.example:8443/forge",
    repository: "team/app",
    number: 17,
    url: "https://code.example:8443/forge/team/app/pulls/17",
  })
  expect(readPullRequestUrl("https://codeberg.org/me/app/pulls/3")?.url).toBe(
    "https://codeberg.org/me/app/pulls/3"
  )
})

test("reads Bitbucket Data Center links of projects and personal repositories", () => {
  expect(
    readSelfHostedPullRequest(
      "https://bit.example/bitbucket/projects/KEY/repos/app/pull-requests/9/overview"
    )
  ).toMatchObject({
    host: "bitbucketDataCenter",
    server: "https://bit.example/bitbucket",
    repository: "KEY/app",
    url: "https://bit.example/bitbucket/projects/KEY/repos/app/pull-requests/9",
  })
  expect(
    readSelfHostedPullRequest(
      "https://bit.example/users/octo/repos/app/pull-requests/2"
    )?.repository
  ).toBe("~octo/app")
})

test("refuses links a self-hosted server shouldn't be asked about", () => {
  for (const link of [
    "http://code.example/team/app/pulls/1",
    "https://user:pass@code.example/team/app/pulls/1",
    "https://code.example:99999/team/app/pulls/1",
    "https://code.example/team/../app/pulls/1",
    "https://code.example/team/app/pulls/0",
    "https://code.example/app/pulls/1",
    "https://bit.example/projects/KEY/app/pull-requests/1",
    "https://bitbucket.org/team/app/pull-requests/1",
    "https://github.com/team/app/pulls/1",
  ]) {
    expect(readSelfHostedPullRequest(link)).toBeUndefined()
  }
})

function command(subject: string, output: string): ReplyPart {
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

test("links a pull request an agent opened only on a connected server", () => {
  const link = "https://code.example/team/app/pulls/4"
  const opened = command("gt pr create --title x", `${link}\n`)
  expect(findOpenedPullRequest([opened])).toBeUndefined()
  expect(findOpenedPullRequest([opened], ["https://code.example"])).toBe(link)
  expect(
    findOpenedPullRequest([opened], ["https://other.example"])
  ).toBeUndefined()
})

const servers = (id: string, accounts: Record<string, unknown>[]) =>
  rememberReviewServers({
    id,
    accounts: accounts.map((account) => ({
      key: "k",
      login: "me",
      active: true,
      error: null,
      ...account,
    })),
  } as unknown as HostStatus)

test("a server's host name has no case, and its path keeps one", () => {
  expect(
    sameServer("https://Code.Example/Forge", "https://code.example/Forge")
  ).toBe(true)
  expect(
    sameServer("https://code.example/Forge", "https://code.example/forge")
  ).toBe(false)
  expect(
    readSelfHostedPullRequest("https://Code.Example/Forge/team/app/pulls/1")
      ?.server
  ).toBe("https://code.example/Forge")

  const accounts = pullRequestAccounts([
    {
      id: "forgejo",
      accounts: [
        {
          key: "k",
          hostname: "https://code.example/Forge",
          login: "me",
          active: true,
          error: null,
        },
      ],
    } as unknown as HostStatus,
  ])
  expect(accounts[0]?.hostname).toBe("https://code.example/Forge")
  const read = (url: string) => {
    const address = readPullRequestUrl(url)
    return address && accountFor(accounts, address)
  }
  expect(read("https://CODE.example/Forge/team/app/pulls/1")).toBeDefined()
  expect(read("https://code.example/forge/team/app/pulls/1")).toBeUndefined()
})

test("keeps an agent's own words for a link to a connected server", () => {
  servers("forgejo", [{ hostname: "https://code.example" }])
  const link = "https://code.example/team/app/pulls/4"
  expect(describeWebLink(link, link)?.label).toBe("PR #4")
  expect(describeWebLink(link, "#4")?.label).toBe("PR #4")
  expect(describeWebLink(link, "the fix")).toMatchObject({
    host: "forgejo",
    label: undefined,
  })
  // Another site with the same shape is only a link.
  expect(
    describeWebLink("https://other.example/team/app/pulls/4", "x")?.host
  ).toBeUndefined()
})

test("tells agents the bkt context of the server, quoted", () => {
  const link = "https://bit.example/projects/KEY/repos/app/pull-requests/9"
  servers("bitbucketDataCenter", [{ hostname: "https://bit.example" }])
  expect(hostCommands({ url: link, number: 9, headRef: "b" }).view).toBe(
    "bkt pr view 9 --project 'KEY' --repo 'app'"
  )
  servers("bitbucketDataCenter", [
    { hostname: "https://bit.example", context: "work's dc" },
  ])
  expect(hostCommands({ url: link, number: 9, headRef: "b" }).view).toBe(
    "bkt pr view 9 --project 'KEY' --repo 'app' --context 'work'\\''s dc'"
  )
})
