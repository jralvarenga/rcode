import { expect, test } from "bun:test"

import {
  addCommentFiles,
  clearSentComment,
  readDraft,
  refuseFile,
  writeComment,
} from "@/lib/comments/drafts"

const MB = 1024 * 1024
const github = { attaches: "media", site: "GitHub", needsWrite: true } as const
const linear = { attaches: "anything", site: "Linear" } as const

test("GitHub takes images and videos within its limits", () => {
  expect(refuseFile({ name: "Shot.PNG", size: 10 * MB }, github)).toBe(
    undefined
  )
  expect(refuseFile({ name: "demo.mov", size: 15 * MB }, github)).toBe(
    undefined
  )
  expect(refuseFile({ name: "shot.png", size: 11 * MB }, github)).toContain(
    "10 MB"
  )
  expect(refuseFile({ name: "run.log", size: 10 }, github)).toContain(
    "only takes images and videos"
  )
})

test("other trackers take any file up to 20 MB, but no empty one", () => {
  expect(refuseFile({ name: "run.log", size: 20 * MB }, linear)).toBe(undefined)
  expect(refuseFile({ name: "run.log", size: 21 * MB }, linear)).toContain(
    "20 MB"
  )
  expect(refuseFile({ name: "run.log", size: 0 }, linear)).toContain("empty")
})

test("says why nothing can be attached", () => {
  const file = { name: "shot.png", size: 10 }
  expect(
    refuseFile(file, { attaches: "nothing", site: "Azure DevOps" })
  ).toContain("Azure DevOps")
  expect(refuseFile(file, { ...github, attaches: "nothing" })).toContain(
    "write to the repository"
  )
})

test("Origin takes no SVG, and Bitbucket only images", () => {
  const origin = { attaches: "media", site: "Origin" } as const
  const svg = { name: "logo.svg", size: 10 }
  expect(refuseFile(svg, github)).toBe(undefined)
  expect(refuseFile(svg, origin)).toContain("only takes images and videos")
  expect(refuseFile({ name: "demo.mp4", size: 10 }, origin)).toBe(undefined)

  const bitbucket = { attaches: "images", site: "Bitbucket" } as const
  expect(refuseFile({ name: "shot.webp", size: 11 * MB }, bitbucket)).toBe(
    undefined
  )
  for (const name of ["demo.mp4", "logo.svg", "run.log"]) {
    expect(refuseFile({ name, size: 10 }, bitbucket)).toContain("PNG, JPEG")
  }
})

test("a comment that was sent goes, but not what was added since", () => {
  const url = "https://linear.app/acme/issue/ENG-9"
  const target = { ...linear, url, term: "issue" }
  addCommentFiles(target, [new File(["a"], "a.log")])
  writeComment(url, "Hi ")
  const sent = { ...readDraft(url), text: "Hi" }
  addCommentFiles(target, [new File(["b"], "b.log")])
  clearSentComment(url, sent)
  expect(readDraft(url).text).toBe("")
  expect(readDraft(url).files.map(({ name }) => name)).toEqual(["b.log"])

  writeComment(url, "Something else")
  clearSentComment(url, sent)
  expect(readDraft(url).text).toBe("Something else")
})
