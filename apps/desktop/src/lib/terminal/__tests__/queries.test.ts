import { expect, test } from "bun:test"

import type { ListedTerminal } from "@/models/terminal"

// The query client listens to the window.
Object.assign(globalThis, { window: globalThis })
const { newestOwn } = await import("@/lib/terminal/queries")

function terminal(
  id: string,
  overrides: Partial<ListedTerminal> = {}
): ListedTerminal {
  return {
    id,
    kind: "own",
    pid: 1,
    scope: "chat",
    app: null,
    appPath: null,
    tty: null,
    shell: "zsh",
    folder: "/work",
    command: null,
    commandLine: null,
    startedAt: 0,
    servers: [],
    processes: [],
    running: null,
    conversation: null,
    openAs: null,
    hostsApp: false,
    ...overrides,
  }
}

test("rcode's own terminals come from the newer read", () => {
  const all = {
    data: [
      terminal("a", { command: "vite" }),
      terminal("x", { kind: "outside" }),
    ],
    dataUpdatedAt: 1000,
  }
  const own = { data: [terminal("a")], dataUpdatedAt: 2000 }

  const found = newestOwn(all, own)

  expect(found.get("a")?.command).toBeNull()
  expect(found.has("x")).toBe(false)
  expect(newestOwn(all, { ...own, dataUpdatedAt: 500 }).get("a")?.command).toBe(
    "vite"
  )
})

test("one the newer read doesn't have yet comes from the older", () => {
  const all = { data: [terminal("a"), terminal("b")], dataUpdatedAt: 1000 }
  const own = {
    data: [terminal("a", { command: "bun dev" })],
    dataUpdatedAt: 2000,
  }

  const found = newestOwn(all, own)

  expect(found.get("a")?.command).toBe("bun dev")
  expect(found.has("b")).toBe(true)
})

test("nothing read yet is nothing found", () => {
  const nothing = { data: undefined, dataUpdatedAt: 0 }
  expect(newestOwn(nothing, nothing).size).toBe(0)
})
