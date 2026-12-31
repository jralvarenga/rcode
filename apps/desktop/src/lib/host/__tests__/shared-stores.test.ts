import { expect, test } from "bun:test"
import { join } from "node:path"

const src = join(import.meta.dir, "../../..")

test("every store kept with the chats is read again once they load", async () => {
  const start = await Bun.file(join(src, "lib/start-chats.ts")).text()
  const stores: string[] = []
  for await (const path of new Bun.Glob("**/*.ts").scan(src)) {
    const text = await Bun.file(join(src, path)).text()
    if (!text.includes("createJSONStorage(() => sharedStorage)")) continue
    const names = text.matchAll(/export const (use\w+) = create/g)
    stores.push(...[...names].map(([, name]) => name ?? ""))
  }
  expect(stores).toContain("useKeyRevisions")
  for (const store of stores) {
    expect(start).toMatch(new RegExp(`^ {8}${store},$`, "m"))
  }
})
