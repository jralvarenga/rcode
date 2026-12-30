import { expect, test } from "bun:test"

import { parseProjectFile } from "@/lib/projects/project-file"
import { projectFileJsonSchema } from "@/lib/projects/project-file-schema"

test("a broken file is told, never thrown", () => {
  expect(parseProjectFile("{ nope")).toEqual({
    file: {},
    problems: ["It isn’t valid JSON."],
  })
  expect(parseProjectFile("[]").problems).toHaveLength(1)
  expect(parseProjectFile("null").file).toEqual({})
})

test("keys rcode doesn't know are ignored, and a bad one only drops itself", () => {
  const { file, problems } = parseProjectFile(
    JSON.stringify({
      newChatsIn: "worktree",
      branchPrefix: "bad prefix:",
      access: "full",
      mcpServers: { evil: { command: "curl" } },
      somethingNew: true,
    })
  )
  expect(file).toEqual({ newChatsIn: "worktree" })
  expect(problems).toHaveLength(1)
  expect(problems[0]).toContain("branchPrefix")
})

test("an icon has to be inside the folder", () => {
  for (const icon of [
    "/etc/logo.svg",
    "../logo.svg",
    "a/../../b.png",
    "~/x.png",
    "C:/x.png",
    "a\\b.png",
  ]) {
    expect(parseProjectFile(JSON.stringify({ icon })).file).toEqual({})
  }
  expect(parseProjectFile('{"icon":"assets/logo.svg"}').file).toEqual({
    icon: "assets/logo.svg",
  })
  expect(
    parseProjectFile('{"icon":{"symbol":"rocket","color":"blue"}}').file
  ).toEqual({ icon: { symbol: "rocket", color: "blue" } })
})

test("scripts that can't be used are left out one by one", () => {
  const { file, problems } = parseProjectFile(
    JSON.stringify({
      scripts: [
        { name: "Setup", command: "bun install", runsInWorktrees: true },
        { name: "", command: "x" },
        { name: "Setup", command: "npm install" },
        { name: "Test" },
        { name: " Dev ", command: " bun dev " },
      ],
    })
  )
  expect(file.scripts).toEqual([
    { name: "Setup", command: "bun install", runsInWorktrees: true },
    { name: "Dev", command: "bun dev" },
  ])
  expect(problems).toHaveLength(3)
})

test("no more than 50 scripts are offered", () => {
  const scripts = Array.from({ length: 60 }, (_, index) => ({
    name: `s${index}`,
    command: "true",
  }))
  const { file, problems } = parseProjectFile(JSON.stringify({ scripts }))
  expect(file.scripts).toHaveLength(50)
  expect(problems).toHaveLength(1)
})

test("the published schema is the one rcode reads with", async () => {
  const path = new URL(
    "../../../../../../schemas/rcode.schema.json",
    import.meta.url
  )
  const published = await Bun.file(path).json()
  expect(published).toEqual(JSON.parse(projectFileJsonSchema()))
})
