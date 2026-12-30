import { expect, test } from "bun:test"

import { describeWebLink } from "@/lib/chat/web-links"
import type { HostId } from "@/models/accounts/connection"

test.each<[string, HostId, string]>([
  ["https://github.com/acme/app/pull/9/files", "github", "PR #9"],
  ["https://bitbucket.org/acme/app/pull-requests/14", "bitbucket", "PR #14"],
  ["https://gitlab.com/group/team/app/-/merge_requests/3", "gitlab", "MR !3"],
  ["https://cursor.com/codebase/acme/app/pull/9", "origin", "PR #9"],
  [
    "https://dev.azure.com/acme/My%20Platform/_git/web/pullrequest/7",
    "azure",
    "PR !7",
  ],
])("labels a bare forge review link %s", (url, host, label) => {
  expect(describeWebLink(url, url)).toMatchObject({ host, label })
})

test.each<[string, HostId, string]>([
  ["https://www.github.com/acme/app.git", "github", "acme/app"],
  ["https://origin.cursor.com/acme/app.git", "origin", "acme/app"],
  ["https://cursor.com/codebase/acme/app", "origin", "acme/app"],
  [
    "https://dev.azure.com/acme/My%20Platform/_git/web",
    "azure",
    "acme/My Platform/web",
  ],
])("labels a bare repository link %s", (url, host, label) => {
  expect(describeWebLink(url, "source")).toMatchObject({ host, label })
})

test("keeps descriptive text and expands a shorthand PR label", () => {
  const url = "https://github.com/acme/app/pull/9"
  expect(describeWebLink(url, "the proposed fix")?.label).toBeUndefined()
  expect(describeWebLink(url, "#9")?.label).toBe("PR #9")
})

test("keeps the readable host and path of a bare web link", () => {
  const url = "https://chatgpt.com/codex?from=chat#features"
  expect(describeWebLink(url, url)?.label).toBe("chatgpt.com/codex")
  expect(describeWebLink(url, "the Codex page")?.label).toBeUndefined()
})

test("looks up the public domain without the subdomain or URL details", () => {
  const url = "https://user:pass@docs.example.co.uk:8443/guide?token=abc#part"
  expect(describeWebLink(url, "[1]")).toEqual({
    site: "docs.example.co.uk",
    label: "docs.example.co.uk",
    favicon: "https://icons.duckduckgo.com/ip3/example.co.uk.ico",
  })
})

test("matches a forge by its actual hostname", () => {
  const link = describeWebLink("https://github.com.example.org/team/repo", "1")
  expect(link?.host).toBeUndefined()
  expect(link?.label).toBe("github.com.example.org")
  expect(
    describeWebLink("https://cursor.com/pricing", "1")?.host
  ).toBeUndefined()
})

test.each([
  "https://127.0.0.1/guide",
  "https://printer.local/guide",
  "https://service.internal/guide",
  "https://hidden.onion/guide",
])("skips favicon requests for %s", (url) => {
  expect(describeWebLink(url, "1")?.favicon).toBeUndefined()
})

test.each(["mailto:a@example.org", "javascript:alert(1)", "/tmp/foo"])(
  "keeps %s out of web link handling",
  (url) => {
    expect(describeWebLink(url, "1")).toBeUndefined()
  }
)
