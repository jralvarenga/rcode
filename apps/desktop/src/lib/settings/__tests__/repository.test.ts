import { expect, test } from "bun:test"

import { describeRepository } from "@/lib/settings/repository"

test("names a repository and finds its page, whatever the link", () => {
  const github = {
    name: "a/b",
    hostname: "github.com",
    host: "github",
    page: "https://github.com/a/b",
  } as const
  for (const url of [
    "https://github.com/a/b.git",
    "git@github.com:a/b.git",
    "ssh://git@github.com/a/b",
  ]) {
    expect(describeRepository(url)).toEqual(github)
  }
  expect(describeRepository("https://git.acme.dev/x/y/z")).toEqual({
    name: "x/y/z",
    hostname: "git.acme.dev",
    host: undefined,
    page: "https://git.acme.dev/x/y/z",
  })
})
