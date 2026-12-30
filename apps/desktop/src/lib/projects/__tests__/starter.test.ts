import { expect, test } from "bun:test"

import { suggestIcon } from "@/lib/projects/icons"
import { parseProjectFile } from "@/lib/projects/project-file"
import { starterProjectFile } from "@/lib/projects/starter"

test("a first rcode.json has the icon and the scripts that run here", () => {
  const text = starterProjectFile({
    icon: { kind: "symbol", name: "rocket", color: "teal" },
    scripts: [
      { id: "1", name: "Setup", command: "bun install", runsInWorktrees: true },
      { id: "2", name: "Pending", command: "make", isPending: true },
    ],
  })
  const { file, problems } = parseProjectFile(text)
  expect(problems).toEqual([])
  expect(file.icon).toEqual({ symbol: "rocket", color: "teal" })
  expect(file.scripts).toEqual([
    { name: "Setup", command: "bun install", runsInWorktrees: true },
  ])
})

test("an image icon isn't written, since its file isn't known", () => {
  const text = starterProjectFile({
    icon: { kind: "image", url: "data:image/png;base64,AA==" },
  })
  expect(JSON.parse(text)).toEqual({ $schema: expect.any(String) })
})

test("the icon rcode suggests isn't written, since nobody picked it", () => {
  const text = starterProjectFile({ icon: suggestIcon("shop") })
  expect(JSON.parse(text)).toEqual({ $schema: expect.any(String) })
})
