import { expect, test } from "bun:test"

import {
  commandAgent,
  countRunning,
  groupTerminals,
  isNamedAfterCommand,
  listServers,
  quoteOutput,
  searchTerminals,
  serverAddress,
  terminalName,
} from "@/lib/terminal/describe"
import type { ListedTerminal } from "@/models/terminal"

const vite = {
  pid: 2,
  port: 5173,
  host: "localhost",
  name: "Vite",
  isWeb: true,
  job: null,
}

function terminal(change: Partial<ListedTerminal>): ListedTerminal {
  return {
    id: "a",
    kind: "own",
    pid: 1,
    scope: null,
    app: null,
    appPath: null,
    tty: null,
    shell: "zsh",
    folder: "/Users/me/shop",
    command: null,
    commandLine: null,
    startedAt: 0,
    servers: [],
    processes: [],
    running: null,
    conversation: null,
    openAs: null,
    hostsApp: false,
    ...change,
  }
}

test("groups by where they are open, with the busy ones first", () => {
  const sections = groupTerminals([
    terminal({ id: "idle" }),
    terminal({ id: "runs", command: "vim" }),
    terminal({ id: "serves", command: "bun dev", servers: [vite] }),
    terminal({ id: "out", kind: "outside", app: "cmux" }),
    terminal({ id: "agent", kind: "agent", app: "claude", command: "vite" }),
  ])
  expect(
    sections.map(({ title, terminals }) => [title, terminals.map((t) => t.id)])
  ).toEqual([
    ["rcode", ["serves", "runs", "idle"]],
    ["cmux", ["out"]],
    ["Started by agents", ["agent"]],
  ])
})

test("counts what runs and finds by command, server and folder", () => {
  const all = [
    terminal({ id: "idle" }),
    terminal({ id: "dev", command: "bun dev", servers: [vite] }),
  ]
  expect(countRunning(all)).toBe(1)
  expect(searchTerminals(all, "vite 5173").map(({ id }) => id)).toEqual(["dev"])
  expect(searchTerminals(all, "shop")).toHaveLength(2)
  expect(searchTerminals(all, "nothing")).toHaveLength(0)
})

test("names a terminal by what runs, else by its folder", () => {
  expect(terminalName(terminal({ command: "bun dev" }))).toBe("bun dev")
  expect(terminalName(terminal({}))).toBe("shop")
  expect(terminalName(terminal({ folder: null }))).toBe("zsh")
  const claude = terminal({ command: "claude --settings /a/very/long/path" })
  expect(terminalName(claude)).toBe("Claude Code")
  expect(isNamedAfterCommand(claude)).toBe(false)
  expect(isNamedAfterCommand(terminal({ command: "bun dev" }))).toBe(true)
  const conversation = { title: "Fix the cart", isWorking: true }
  expect(terminalName({ ...claude, conversation })).toBe("Fix the cart")
  expect(terminalName(terminal({ command: "constructor" }))).toBe("constructor")
})

test("knows agents and addresses", () => {
  expect(commandAgent("codex resume")).toBe("openai")
  expect(commandAgent("bun dev")).toBeUndefined()
  expect(serverAddress(vite)).toBe("localhost:5173")
  expect(serverAddress({ ...vite, host: "*" })).toBe("localhost:5173")
  expect(serverAddress({ ...vite, host: "fe80::1" })).toBe("[fe80::1]:5173")
})

test("quotes output whole, even with fences in it", () => {
  expect(quoteOutput("\nerror:   \n  at x  \n\n")).toBe(
    "```\nerror:\n  at x\n```\n"
  )
  expect(quoteOutput("```js")).toBe("````\n```js\n````\n")
})

test("lists what a browser can open first", () => {
  const postgres = {
    ...vite,
    port: 5432,
    name: "PostgreSQL",
    isWeb: false,
    job: null,
  }
  const all = [terminal({ servers: [postgres] }), terminal({ servers: [vite] })]
  expect(listServers(all).map(({ server }) => server.name)).toEqual([
    "Vite",
    "PostgreSQL",
  ])
})
