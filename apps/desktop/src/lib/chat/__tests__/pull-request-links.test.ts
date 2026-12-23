import { describe, expect, test } from "bun:test"

import {
  addLink,
  hideLink,
  isAbout,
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
  for (const bad of ["", "#0", "main", "https://gitlab.com/me/app/pull/7"]) {
    expect(readReference(bad)).toBeUndefined()
  }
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
