import { afterAll, beforeEach, expect, test } from "bun:test"

import type { HostAccount } from "@/models/accounts/connection"
import { mcpServersSchema } from "@/models/mcp"

const stubs = {
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
}
const before = new Map(
  Object.keys(stubs).map((name) => [name, Reflect.get(globalThis, name)])
)
Object.assign(globalThis, stubs)

const {
  accountLabel,
  allowedAccount,
  isKeyReference,
  offerAccount,
  onePasswordAccounts,
  serversReading,
  toProviderId,
  useOnePassword,
} = await import("@/lib/secrets/one-password")

afterAll(() => {
  for (const [name, value] of before) {
    if (value === undefined) Reflect.deleteProperty(globalThis, name)
    else Reflect.set(globalThis, name, value)
  }
})

const mine = { id: "ME", label: "me@example.com" }
const work = { id: "WORK", label: "me@acme.com" }

beforeEach(() => useOnePassword.setState({ accounts: [] }))

test("a reference sent from elsewhere only uses the account it names, when on", () => {
  expect(allowedAccount("WORK")).toBeUndefined()
  offerAccount(mine, true)
  // Never another account, whose vault of that name can hold another key.
  expect(allowedAccount("WORK")).toBeUndefined()
  expect(allowedAccount()).toBeUndefined()
  offerAccount(work, true)
  expect(allowedAccount("WORK")).toBe("WORK")
  offerAccount(work, false)
  expect(onePasswordAccounts()).toEqual([mine])
})

test("accounts with the same email say where they are", () => {
  const account = (key: string, hostname: string): HostAccount => ({
    key,
    hostname,
    login: "me@example.com",
    name: null,
    avatarUrl: null,
    active: true,
    error: null,
  })
  const one = account("a", "my.1password.com")
  const other = account("b", "acme.1password.com")
  expect(accountLabel(one, [one])).toBe("me@example.com")
  expect(accountLabel(other, [one, other])).toBe("me@example.com · acme")
})

test("a header's reference can have a word before it", () => {
  expect(isKeyReference("op://a/b/c")).toBe(true)
  expect(isKeyReference("Bearer op://a/b/c")).toBe(true)
  expect(isKeyReference("a b op://a/b/c")).toBe(false)
  expect(isKeyReference("op://a/b")).toBe(false)
})

test("finds the servers that read a key with an account", () => {
  const field = (reference: unknown) => ({
    name: "KEY",
    value: "",
    isSecret: true,
    savedAs: null,
    reference,
  })
  const server = (name: string, reference?: unknown) => ({
    name,
    isEnabled: true,
    isSignedIn: false,
    server: { type: "stdio", command: "x", args: [], env: [field(reference)] },
  })
  const servers = mcpServersSchema.parse({
    servers: [
      server("db", { account: "ME", reference: "op://a/b/c" }),
      server("plain"),
    ],
    agentServersOff: [],
  })
  expect(serversReading("ME", servers)).toEqual(["db"])
  expect(serversReading("WORK", servers)).toEqual([])
})

test("ids fit T3 Code's names", () => {
  expect(toProviderId("my.1password.com")).toBe("my-1password-com")
})
