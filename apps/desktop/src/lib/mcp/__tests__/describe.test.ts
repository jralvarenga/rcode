import { describe, expect, test } from "bun:test"

import { describeCheck, describeServer } from "@/lib/mcp/describe"

const command = (...args: string[]) =>
  describeServer({ type: "stdio", command: "npx", args, env: [] })

describe("describeServer", () => {
  test("shows only the host of an address", () => {
    const url = "https://me:hunter2@mcp.example.com/s/hunter2?key=hunter2"
    expect(
      describeServer({ type: "http", url, headers: [], oauth: null })
    ).toBe("mcp.example.com")
  })

  test("shows a plain command as it is", () => {
    expect(command("-y", "@example/mcp-server", "--port", "80")).toBe(
      "npx -y @example/mcp-server --port 80"
    )
  })

  test("masks what looks like a credential", () => {
    expect(command("--api-key", "hunter2")).toBe("npx --api-key ••••")
    expect(command("--token=hunter2")).toBe("npx --token=••••")
    expect(command("sk1234567890abcdefghijklmnop")).toBe("npx ••••")
    expect(command("postgres://me:hunter2@db.example/app")).toBe(
      "npx postgres://db.example"
    )
  })

  test("keeps the name of a variable", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell variable
    expect(command("--token", "${TOKEN}")).toBe("npx --token ${TOKEN}")
  })
})

test("names every variable that isn’t set", () => {
  const text = (...names: string[]) =>
    describeCheck({ type: "missingVariables", names }).text
  expect(text("A")).toBe("A isn’t set")
  expect(text("A", "B")).toBe("A, B aren’t set")
})
