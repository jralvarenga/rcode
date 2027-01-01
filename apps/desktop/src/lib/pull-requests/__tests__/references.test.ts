import { expect, test } from "bun:test"

import { linkReferences, resolveRelative } from "@/lib/pull-requests/references"

const gitlab = "https://git.example.com/group/app/-/merge_requests/4"
const github = "https://github.com/me/app/pull/4"

test("links GitLab's merge requests and issues to the project", () => {
  expect(linkReferences("Follows !12, fixes #3.", gitlab)).toBe(
    "Follows [!12](https://git.example.com/group/app/-/merge_requests/12), fixes [#3](https://git.example.com/group/app/-/issues/3)."
  )
})

test("leaves code, links, headings and other hosts alone", () => {
  const text = [
    "`!12` and [see #3](https://x.dev/#3) and https://x.dev/a#4",
    "```",
    "#5 !6",
    "```",
    "# Title",
    "other!7 a/#8 &#9;",
  ].join("\n")
  expect(linkReferences(text, gitlab)).toBe(text)
  expect(linkReferences("Fixes #3", github)).toBe("Fixes #3")
})

test("resolves GitLab uploads from the project, the rest from the page", () => {
  expect(resolveRelative("/uploads/ab/shot.png", gitlab)).toBe(
    "https://git.example.com/group/app/uploads/ab/shot.png"
  )
  expect(resolveRelative("/uploads/ab/shot.png", github)).toBe(
    "https://github.com/uploads/ab/shot.png"
  )
  expect(resolveRelative("notes.md", github)).toBe(
    "https://github.com/me/app/pull/notes.md"
  )
})

test("resolves the uploads of a GitLab issue from its project", () => {
  expect(
    resolveRelative(
      "/uploads/ab/shot.png",
      "https://git.example.com/group/app/-/issues/4"
    )
  ).toBe("https://git.example.com/group/app/uploads/ab/shot.png")
})
