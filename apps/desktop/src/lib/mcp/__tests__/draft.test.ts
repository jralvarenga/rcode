import { describe, expect, test } from "bun:test"

import { newField, suggestName, toDraft, toServer } from "@/lib/mcp/draft"
import type { McpServer } from "@/models/mcp"

const server: McpServer = {
  type: "stdio",
  command: "sh",
  args: ["-c", "one\ntwo"],
  env: [
    { name: "KEY", value: "", isSecret: true, savedAs: "KEY", reference: null },
  ],
}

describe("toServer", () => {
  test("gives back a server nobody changed", () => {
    expect(toServer(toDraft("db", server), server)).toEqual(server)
  })

  test("reads one argument per line", () => {
    const draft = { ...toDraft("db", server), args: " -y \n\n tool" }
    expect(toServer(draft, server)).toMatchObject({ args: ["-y", "tool"] })
  })

  test("leaves out rows nobody wrote in", () => {
    const named = { ...newField(), name: "KEY" }
    const draft = {
      ...toDraft(),
      url: " https://a.example ",
      headers: [newField(), named],
    }
    expect(toServer(draft)).toEqual({
      type: "http",
      url: "https://a.example",
      headers: [
        {
          name: "KEY",
          value: "",
          isSecret: true,
          savedAs: null,
          reference: null,
        },
      ],
      oauth: null,
    })
  })

  test("keeps a client’s saved secret without showing it", () => {
    const http: McpServer = {
      type: "http",
      url: "https://a.example",
      headers: [],
      oauth: {
        id: "me",
        secret: null,
        hasSavedSecret: true,
        reference: null,
        issuer: null,
        tokenEndpoint: null,
      },
    }
    expect(toServer(toDraft("web", http), http)).toEqual(http)
    const without = { ...toDraft("web", http), hasClient: false }
    expect(toServer(without, http)).toMatchObject({ oauth: null })
  })
})

test("suggests a name every CLI takes", () => {
  expect(suggestName("Linear")).toBe("linear")
  expect(suggestName("My DB (dev)")).toBe("my-db-dev")
  expect(suggestName("2fa.server")).toBe("fa-server")
  expect(suggestName("rcode")).toBe("my-rcode")
  expect(suggestName("日本")).toBe("server")
  expect(suggestName("a".repeat(60))).toHaveLength(48)
})

test("a key from 1Password goes back as a reference, with nothing kept", () => {
  const reference = { account: "work", reference: "Bearer op://a/b/c" }
  const server: McpServer = {
    type: "http",
    url: "https://mcp.example.com",
    headers: [
      {
        name: "Authorization",
        value: "",
        isSecret: true,
        savedAs: "Authorization",
        reference,
      },
    ],
    oauth: {
      id: "me",
      secret: null,
      hasSavedSecret: true,
      reference,
      issuer: null,
      tokenEndpoint: null,
    },
  }
  const draft = toDraft("web", server)
  expect(draft.headers[0]).toMatchObject({
    value: "Bearer op://a/b/c",
    account: "work",
    savedAs: null,
  })
  expect(toServer(draft)).toMatchObject({
    headers: [{ value: "", savedAs: null, reference }],
    oauth: { secret: null, hasSavedSecret: false, reference },
  })
})
