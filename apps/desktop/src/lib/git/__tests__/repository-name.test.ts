import { expect, test } from "bun:test"

import { repositoryName } from "@/lib/git/repository-name"

test("names a repository after its folder", () => {
  expect(repositoryName("/code/rcode")).toBe("rcode")
  expect(repositoryName("/code/My café app/")).toBe("My-cafe-app")
  expect(repositoryName("C:\\code\\.dotfiles")).toBe("dotfiles")
})
