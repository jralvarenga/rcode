import { expect, test } from "bun:test"

import {
  accountFor,
  lookupAccount,
  pullRequestAccounts,
} from "@/lib/pull-requests/accounts"
import type { HostAccount, HostStatus } from "@/models/accounts/connection"

function status(id: HostStatus["id"], accounts: Partial<HostAccount>[]) {
  return {
    id,
    installed: true,
    path: null,
    version: null,
    auth: "signedIn",
    installCommand: "",
    signInCommand: "",
    message: null,
    accounts: accounts.map((account) => ({
      key: "k",
      login: "me",
      name: null,
      avatarUrl: null,
      hostname: "example.com",
      active: true,
      error: null,
      ...account,
    })),
  } satisfies HostStatus
}

const statuses = [
  status("github", [
    { key: "me", hostname: "github.com", active: true },
    { key: "work", hostname: "github.com", active: false },
  ]),
  status("gitlab", [
    { key: "gitlab.com", hostname: "gitlab.com" },
    { key: "git.corp.dev", hostname: "git.corp.dev", login: "rigo" },
    { key: "broken.dev", hostname: "broken.dev", error: "401" },
  ]),
  status("bitbucket", [
    { key: "api.bitbucket.org", hostname: "bitbucket.org" },
    { key: "team-b", hostname: "bitbucket.org" },
  ]),
  undefined,
]

test("reads GitHub's active account and one per instance of the others", () => {
  expect(pullRequestAccounts(statuses).map(({ key }) => key)).toEqual([
    "github:github.com:me",
    "gitlab:gitlab.com:gitlab.com",
    "gitlab:git.corp.dev:git.corp.dev",
    "bitbucket:bitbucket.org:api.bitbucket.org",
  ])
})

test("a pull request is read by its host's account, GitLab's by instance", () => {
  const accounts = pullRequestAccounts(statuses)
  expect(
    accountFor(accounts, { host: "gitlab", hostname: "Git.Corp.dev" })?.login
  ).toBe("rigo")
  expect(
    accountFor(accounts, { host: "gitlab", hostname: "other.dev" })
  ).toBeUndefined()
  expect(accountFor(accounts, { host: "origin", hostname: "cursor.com" })).toBe(
    undefined
  )
  expect(
    lookupAccount(accounts, undefined, "https://github.com/me/app/pull/1")
  ).toBe("github:github.com:me")
  expect(lookupAccount([], "/work/app", "main")).toBeUndefined()
  expect(lookupAccount(accounts, "/work/app", "main")).toContain(",")
})
