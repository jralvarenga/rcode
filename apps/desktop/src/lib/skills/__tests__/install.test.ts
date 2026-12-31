import { afterAll, expect, test } from "bun:test"

/** Stands in for the Rust side. */
const asked: unknown[] = []
const stubs = {
  isTauri: true,
  window: globalThis,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === "install_skills") {
        asked.push(args.source)
        if (String(args.source).includes("gone")) throw new Error("Not found")
      }
      // This window has the chats itself, without a server.
      if (command === "host_connection") return null
      return { skills: [], found: [], agents: [] }
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
const { installAll } = await import("@/lib/skills/skills")

afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

test("a repository that fails doesn't stop the ones after it", async () => {
  const picks = ["gone", "skills"].map((name) => ({
    source: `https://github.com/octocat/${name}.git`,
    commit: null,
    names: ["design"],
  }))
  await expect(installAll(picks)).rejects.toThrow("octocat/gone: Not found")
  expect(asked).toEqual(picks.map(({ source }) => source))
})
