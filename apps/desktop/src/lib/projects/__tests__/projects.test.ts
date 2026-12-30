import { expect, test } from "bun:test"

import { symbolGroups } from "@/lib/projects/icons"
import { pickColor, toMonogram } from "@/lib/projects/monogram"
import {
  projectPath,
  toFolderName,
  workplaceName,
} from "@/lib/projects/projects"
import { isRepositoryLink, parseRepository } from "@/lib/projects/repository"

test("reads the ways people name a repository", () => {
  const github = { url: "https://github.com/a/b.git", name: "b" }
  for (const text of [
    "https://github.com/a/b",
    " https://github.com/a/b.git\n",
    "github.com/a/b/",
    "https://github.com/a/b/tree/main/src?x=1#L2",
    "git clone https://github.com/a/b.git",
  ]) {
    expect(parseRepository(text)).toEqual(github)
  }
  expect(parseRepository("a/b.js")?.name).toBe("b.js")
  expect(parseRepository("git@github.com:a/b.git")).toEqual({
    url: "git@github.com:a/b.git",
    name: "b",
  })
  expect(parseRepository("https://gitlab.com/a/b/c/-/tree/main")).toEqual({
    url: "https://gitlab.com/a/b/c",
    name: "c",
  })
  expect(parseRepository("ssh://git@host:22/a/b.git")?.name).toBe("b")
})

test("clones Azure DevOps repositories at their page", () => {
  const web = {
    url: "https://dev.azure.com/acme/My%20Platform/_git/web",
    name: "web",
  }
  for (const text of [
    "https://dev.azure.com/acme/My%20Platform/_git/web/pullrequest/3",
    "https://acme@dev.azure.com/acme/My%20Platform/_git/web",
    "https://acme.visualstudio.com/My%20Platform/_git/web",
  ]) {
    expect(parseRepository(text)).toEqual(web)
  }
  expect(parseRepository("git@ssh.dev.azure.com:v3/acme/p/web")?.name).toBe(
    "web"
  )
  expect(parseRepository("https://dev.azure.com/acme/p")).toBeUndefined()
  expect(
    parseRepository("https://dev.azure.com/acme/%40etc/_git/web")
  ).toBeUndefined()
})

test("leaves out what git can't or shouldn't clone", () => {
  expect(parseRepository("ssh://git:secret@host/a/b.git")).toBeUndefined()
  for (const text of [
    "",
    "my app",
    "https://github.com/a",
    "http://example.com/a/b",
    "file:///etc/a/b",
    "ext::sh -c id",
    "/Users/me/app",
  ]) {
    expect(parseRepository(text)).toBeUndefined()
  }
  // It could be a name, so it doesn't change what the dialog does.
  expect(isRepositoryLink("web/app")).toBe(false)
  expect(isRepositoryLink("https://github.com/a/b")).toBe(true)
})

test("names folders and where chats work", () => {
  expect(toFolderName("  My  Café App! ")).toBe("my-café-app")
  expect(toFolderName("../..")).toBe("")
  const project = {
    id: "p",
    name: "Shop",
    icon: { kind: "symbol", name: "box", color: "gray" },
    createdAt: 0,
  } as const
  const one = [{ ...project, folders: ["/w/web"] }]
  const two = [{ ...project, folders: ["/w/web", "/w/api"] }]
  expect(workplaceName(one, "/w/web")).toBe("Shop")
  expect(workplaceName(two, "/w/api")).toBe("Shop · api")
  expect(workplaceName(two, "/w/other")).toBe("other")
})

test("gives each symbol its own id", () => {
  const ids = symbolGroups.flatMap(({ icons }) => icons.map(({ id }) => id))
  expect(new Set(ids).size).toBe(ids.length)
})

test("shortens a project's name to two letters, like T3 Code", () => {
  for (const [name, letters] of [
    ["rcode", "RE"],
    ["my cool-app", "MA"],
    ["t3code", "T3"],
    ["x", "XX"],
    ["東京", "東"],
    ["  ", "PR"],
  ] as const) {
    expect(toMonogram(name)).toBe(letters)
  }
  expect(pickColor(" Shop ")).toBe(pickColor("shop"))
})

test("names a file by its place in the project, on Windows too", () => {
  const project = (...folders: string[]) => ({
    id: "p",
    name: "p",
    icon: { kind: "symbol", name: "box", color: "gray" } as const,
    folders,
    createdAt: 0,
  })
  expect(projectPath(project("/w/app"), "/w/app/docs/a.md")).toBe("docs/a.md")
  expect(projectPath(project("/w/app"), "/w/app2/a.md")).toBe("/w/app2/a.md")
  const windows = project("C:\\w\\app", "C:\\w\\api")
  expect(projectPath(windows, "C:\\w\\api\\a.md")).toBe("api/a.md")
})
