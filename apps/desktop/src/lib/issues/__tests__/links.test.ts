import { describe, expect, test } from "bun:test"

import {
  addIssue,
  isSameIssue,
  issueLink,
  issueUrlOf,
  readIssueUrl,
  removeIssue,
} from "@/lib/issues/links"
import { formatKey, shortIssueName } from "@/lib/issues/trackers"
import { issueSummarySchema, type TrackerId } from "@/models/issue"

// The same links as in link.rs, so the page and Rust read them alike.
const links: [string, TrackerId, string][] = [
  ["https://github.com/me/app/issues/12#issuecomment-1", "github", "12"],
  ["https://gitlab.com/a/b/c/-/issues/3", "gitlab", "3"],
  ["https://git.example.com/a/b/-/work_items/3", "gitlab", "3"],
  ["https://linear.app/acme/issue/eng-9/some-title", "linear", "ENG-9"],
  ["https://acme.atlassian.net/browse/OPS-4?focused=1", "jira", "OPS-4"],
  ["https://app.clickup.com/t/86abc12", "clickup", "86abc12"],
  ["https://app.clickup.com/900100/t/86abc12", "clickup", "86abc12"],
  ["https://app.clickup.com/t/900100/OPS-4", "clickup", "OPS-4"],
]

describe("issue links", () => {
  test.each(links)("reads %s", (url, tracker, key) => {
    expect(readIssueUrl(url)).toMatchObject({ tracker, key })
  })

  test.each(links)("opens %s in rcode and finds its way back", (url) => {
    const { params } = issueLink(url)
    const back = issueUrlOf(params._splat)
    expect(back).toBeDefined()
    expect(isSameIssue(back ?? "", url)).toBe(true)
  })

  test.each([
    "https://github.com/me/app/pull/12",
    "https://github.com/me/app/issues/new",
    "http://github.com/me/app/issues/12",
    "https://user:pass@github.com/me/app/issues/12",
    "https://github.com:8080/me/app/issues/12",
    "https://gitlab.com/a/../b/-/issues/3",
    "https://evil.com/browse/OPS-4",
    "https://linear.app/acme/project/eng-9",
    "https://app.clickup.com/900100/v/li/12",
    "javascript:alert(1)",
    "",
  ])("refuses %p", (url) => {
    expect(readIssueUrl(url)).toBeUndefined()
  })

  test("names an issue before its title is read", () => {
    expect(shortIssueName("https://github.com/me/app/issues/12")).toBe(
      "app #12"
    )
    expect(shortIssueName("https://linear.app/acme/issue/ENG-9")).toBe("ENG-9")
  })

  test("writes keys as each tracker does", () => {
    expect(formatKey({ tracker: "gitlab", key: "3" })).toBe("#3")
    expect(formatKey({ tracker: "jira", key: "OPS-4" })).toBe("OPS-4")
  })

  test("links an issue once, the latest first, and takes it off", () => {
    const one = "https://github.com/me/app/issues/1"
    const two = "https://linear.app/acme/issue/ENG-2"
    const both = addIssue(addIssue(undefined, one), two)
    expect(both).toEqual([two, one])
    expect(addIssue(both, "https://GitHub.com/Me/App/issues/1")).toHaveLength(2)
    expect(removeIssue(both, one)).toEqual([two])
  })
})

test("an issue is known by the link its page has", () => {
  const url = "https://linear.app/acme/issue/ENG-9/ship"
  const issue = issueSummarySchema.shape.url.parse(url)
  expect(issue).toBe("https://linear.app/acme/issue/ENG-9")
  expect(issue).toBe(issueUrlOf(issueLink(url).params._splat) ?? "")
})

describe("Azure DevOps work items", () => {
  test.each([
    "https://dev.azure.com/acme/My%20Platform/_workitems/edit/77",
    "https://acme.visualstudio.com/My%20Platform/_workitems/edit/77/",
    "https://acme.visualstudio.com/DefaultCollection/My%20Platform/_workitems/edit/77",
    "dev.azure.com/acme/My%20Platform/_workitems/edit/77?fullScreen=true",
  ])("reads %s into one link", (url) => {
    expect(readIssueUrl(url)).toEqual({
      tracker: "azure",
      host: "dev.azure.com",
      place: "acme/My Platform",
      key: "77",
      url: "https://dev.azure.com/acme/My%20Platform/_workitems/edit/77",
    })
  })

  test("names one by its project and number", () => {
    const url = "https://dev.azure.com/acme/R%26D/_workitems/edit/5"
    expect(shortIssueName(url)).toBe("R&D #5")
    const back = issueUrlOf(issueLink(url).params._splat)
    expect(back).toBe(url)
  })

  test.each([
    "https://dev.azure.com/acme/My%20Platform/_workitems/edit/0",
    "https://dev.azure.com/acme/%40etc/_workitems/edit/3",
    "https://dev.azure.com/ac.me/web/_workitems/edit/3",
    "https://dev.azure.com/acme/web/_workitems/3",
    "https://dev.azure.com/acme/a%2Fb/_workitems/edit/3",
    "https://dev.azure.com/acme/_web/_workitems/edit/3",
    "http://dev.azure.com/acme/web/_workitems/edit/3",
    "https://dev.azure.com.evil.com/acme/web/_workitems/edit/3",
  ])("refuses %s", (url) => {
    expect(readIssueUrl(url)).toBeUndefined()
  })
})
