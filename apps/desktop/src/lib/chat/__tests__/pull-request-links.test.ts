import { describe, expect, test } from "bun:test"

import {
  addLink,
  hideLink,
  isAbout,
  isSamePullRequest,
  readPullRequestUrl,
  readReference,
  shownLinks,
} from "@/lib/chat/pull-request-links"

const url = "https://github.com/me/app/pull/7"
const other = "https://github.com/me/app/pull/8"

test("readReference takes a link on any tab, or a number", () => {
  expect(readReference(` ${url}/files?w=1 `)).toBe(url)
  expect(readReference("github.com/me/app/pull/7#top")).toBe(url)
  expect(readReference("42")).toBe("#42")
  expect(readReference("#42")).toBe("#42")
  expect(readReference("!42")).toBe("#42")
  for (const bad of ["", "#0", "main", "https://gitlab.com/me/app/pull/7"]) {
    expect(readReference(bad)).toBeUndefined()
  }
})

describe("readPullRequestUrl", () => {
  test("reads a link of each host into its normal form", () => {
    expect(
      readPullRequestUrl("https://github.com/me/app/pull/7/files")
    ).toEqual({
      host: "github",
      hostname: "github.com",
      repository: "me/app",
      number: 7,
      url,
    })
    expect(
      readPullRequestUrl(
        "https://gitlab.com/gitlab-org/cli/-/merge_requests/4698/diffs?view=x"
      )
    ).toEqual({
      host: "gitlab",
      hostname: "gitlab.com",
      repository: "gitlab-org/cli",
      number: 4698,
      url: "https://gitlab.com/gitlab-org/cli/-/merge_requests/4698",
    })
    expect(
      readPullRequestUrl(
        "https://bitbucket.org/atlassian/aui/pull-requests/5697/overview"
      )
    ).toEqual({
      host: "bitbucket",
      hostname: "bitbucket.org",
      repository: "atlassian/aui",
      number: 5697,
      url: "https://bitbucket.org/atlassian/aui/pull-requests/5697",
    })
    expect(
      readPullRequestUrl("https://cursor.com/codebase/acme/site/pull/3#top")
    ).toEqual({
      host: "origin",
      hostname: "cursor.com",
      repository: "acme/site",
      number: 3,
      url: "https://cursor.com/codebase/acme/site/pull/3",
    })
  })

  test("reads Origin's old address as its new one", () => {
    expect(
      readPullRequestUrl("https://origin.cursor.com/acme/site/pull/3")?.url
    ).toBe("https://cursor.com/codebase/acme/site/pull/3")
  })

  test("reads GitLab's nested groups and self-managed instances", () => {
    const address = readPullRequestUrl(
      "https://Git.Example.com/a/b/c/name/-/merge_requests/12"
    )
    expect(address?.host).toBe("gitlab")
    expect(address?.hostname).toBe("git.example.com")
    expect(address?.repository).toBe("a/b/c/name")
    expect(address?.url).toBe(
      "https://git.example.com/a/b/c/name/-/merge_requests/12"
    )
  })

  test("refuses links that aren't a pull request of a known shape", () => {
    for (const bad of [
      "http://github.com/me/app/pull/7",
      "ftp://github.com/me/app/pull/7",
      "javascript:alert(1)//github.com/me/app/pull/7",
      "https://user:pass@github.com/me/app/pull/7",
      "https://user@gitlab.com/a/b/-/merge_requests/1",
      "https://github.com:8443/me/app/pull/7",
      "https://git.example.com:444/a/b/-/merge_requests/1",
      "https://gitlab.com/a/../b/-/merge_requests/1",
      "https://gitlab.com/a/%2e%2e/b/-/merge_requests/1",
      "https://bitbucket.org/../aui/pull-requests/1",
      "https://gitlab.com/name/-/merge_requests/1",
      "https://gitlab.com/a/b/-/merge_requests/0",
      "https://gitlab.com/a/b/-/issues/3",
      "https://github.com/me/app/-/merge_requests/1",
      "https://bitbucket.org/a/b/pull/1",
      "https://cursor.com/acme/site/pull/3",
      "https://localhost/a/b/-/merge_requests/1",
      "https://gitlab.com/a/b/-/merge_requests/1x",
      "https://github.com/me/app/pull/7 and more",
      "https://github.com/me/app/pull/99999999999",
    ]) {
      expect(readPullRequestUrl(bad)).toBeUndefined()
    }
  })

  test("tells pull requests apart by host, not by case", () => {
    const gitlab = "https://gitlab.com/me/app/-/merge_requests/7"
    const bitbucket = "https://bitbucket.org/me/app/pull-requests/7"
    expect(isSamePullRequest(gitlab, gitlab.toUpperCase())).toBe(true)
    expect(isSamePullRequest(gitlab, bitbucket)).toBe(false)
    expect(isSamePullRequest(url, bitbucket)).toBe(false)
  })
})

describe("links", () => {
  test("are kept once, the latest first", () => {
    const links = addLink(addLink(addLink([], url), other), url.toUpperCase())
    expect(links).toHaveLength(2)
    expect(links[1]?.url).toBe(other)
  })

  test("one taken off stays off until it's linked again", () => {
    const pr = { url, headRef: "feat/a", repository: "me/app" }
    const chat = { branch: "feat/a", folder: "/work/App" }
    expect(isAbout(chat, pr)).toBe(true)

    const pullRequests = hideLink(addLink([], url), url)
    expect(shownLinks({ pullRequests })).toEqual([])
    expect(isAbout({ ...chat, pullRequests }, pr)).toBe(false)
    expect(shownLinks({ pullRequests: addLink(pullRequests, url) })).toEqual([
      url,
    ])
  })

  test("a chat elsewhere is only about it when it's linked", () => {
    const pr = { url, headRef: "main", repository: "me/app" }
    const chat = { branch: "main", folder: "/work/site" }
    expect(isAbout(chat, pr)).toBe(false)
    expect(isAbout({ ...chat, pullRequests: [{ url }] }, pr)).toBe(true)
  })
})

describe("Azure DevOps pull request links", () => {
  const normal =
    "https://dev.azure.com/acme/My%20Platform/_git/web/pullrequest/7"

  test.each([
    `${normal}?_a=files`,
    "https://acme.visualstudio.com/My%20Platform/_git/web/pullrequest/7",
    "https://acme.visualstudio.com/DefaultCollection/My%20Platform/_git/web/pullrequest/7",
  ])("reads %s into one link", (link) => {
    expect(readPullRequestUrl(link)).toEqual({
      host: "azure",
      hostname: "dev.azure.com",
      repository: "acme/My Platform/web",
      number: 7,
      url: normal,
    })
  })

  test.each([
    "https://dev.azure.com/acme/p/_git/web/pullrequest/0",
    "https://dev.azure.com/acme/My Platform/_git/web/pullrequest/7",
    "https://dev.azure.com/acme/%40etc/_git/web/pullrequest/7",
    "https://dev.azure.com/acme/p/_git/a%2Fb/pullrequest/7",
    "https://dev.azure.com.evil.com/acme/p/_git/web/pullrequest/7",
    "http://dev.azure.com/acme/p/_git/web/pullrequest/7",
  ])("refuses %s", (link) => {
    expect(readPullRequestUrl(link)).toBeUndefined()
  })
})
