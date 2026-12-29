import { describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")

/** What the guest page may use: itself, its models, and plain libraries. */
const ALLOWED = [
  /^@\/guest\//,
  /^@\/models\/guest$/,
  /^@repo\/ui\/(?:components\/[a-z-]+|globals\.css)$/,
  /^(?:react|react-dom\/client|zod|lucide-react|streamdown(?:\/styles\.css)?)$/,
]

function isAllowed(from: string): boolean {
  return ALLOWED.some((pattern) => pattern.test(from))
}

describe("the guest page", () => {
  test("imports nothing of rcode's commands, state or Tauri", async () => {
    const names = await readdir(root, { recursive: true })
    const sources = names.filter((name) => /\.tsx?$/.test(name))
    expect(sources.length).toBeGreaterThan(3)
    for (const name of sources) {
      if (name.includes("__tests__")) continue
      const text = await Bun.file(resolve(root, name)).text()
      const imports = [...text.matchAll(/(?:from |import )"([^"]+)"/g)].map(
        ([, from]) => from ?? ""
      )
      for (const from of imports) {
        expect({ name, from, isAllowed: isAllowed(from) }).toEqual({
          name,
          from,
          isAllowed: true,
        })
      }
    }
  })
})
