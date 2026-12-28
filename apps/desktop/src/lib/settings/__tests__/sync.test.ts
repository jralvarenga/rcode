import { afterAll, beforeEach, expect, test } from "bun:test"

/** Stands in for the Rust side and its repositories. */
const server = { content: "{}", commit: 0, pushes: 0 }
/** Runs while a command is on its way, to change something meanwhile. */
let during: ((command: string) => unknown) | undefined
const kept = new Map<string, string>()
const url = "https://github.com/octocat/settings.git"

const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  },
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      const revision = { branch: "main", commit: String(server.commit) }
      await during?.(command)
      if (command === "read_synced_settings") {
        const commit = String(server.commit)
        return { content: server.content, revision: { ...revision, commit } }
      }
      if (command === "write_synced_settings") {
        const read = args.revision as typeof revision
        if (read.commit !== String(server.commit)) return false
        server.content = String(args.content)
        server.commit += 1
        server.pushes += 1
        return true
      }
      if (command === "create_settings_repository") return url
      return null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
const { usePreferences } = await import("@/lib/chat/preferences")
const {
  connectSettings,
  createSettings,
  disconnectSettings,
  syncSettings,
  useSettingsSync,
} = await import("@/lib/settings/sync")
const before = usePreferences.getState()

afterAll(() => {
  disconnectSettings()
  usePreferences.setState(before, true)
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

beforeEach(() => {
  during = undefined
  disconnectSettings()
  Object.assign(server, { content: "{}", commit: 0, pushes: 0 })
  useSettingsSync.setState({ lastRepository: null })
  usePreferences.setState({ showCat: true, followUps: "steer" })
})

const file = () => JSON.parse(server.content)
const repository = () => useSettingsSync.getState().repository

test("the repository's settings win when connecting, and it gets the rest", async () => {
  server.content = '{"showCat":false,"mine":1}'
  await connectSettings(url)
  expect(usePreferences.getState().showCat).toBe(false)
  expect(file()).toMatchObject({ showCat: false, followUps: "steer", mine: 1 })
  expect(server.pushes).toBe(1)
})

test("choosing not to sync calls off a repository being connected", async () => {
  server.content = '{"showCat":false}'
  during = (command) => {
    if (command === "read_synced_settings") disconnectSettings()
  }
  await connectSettings(url)
  expect(repository()).toBeNull()
  expect(usePreferences.getState().showCat).toBe(true)
  expect(server.pushes).toBe(0)
})

test("a repository created after that is only offered", async () => {
  during = (command) => {
    if (command === "create_settings_repository") disconnectSettings()
  }
  await createSettings("settings")
  expect(repository()).toBeNull()
  expect(useSettingsSync.getState().lastRepository).toBe(url)
})

test("a repository that can't be read changes nothing", async () => {
  server.content = "{"
  await expect(connectSettings(url)).rejects.toThrow("valid JSON")
  expect(repository()).toBeNull()
})

test("one that can't be pushed to stays connected and says why", async () => {
  during = (command) => {
    if (command === "write_synced_settings") throw new Error("No access")
  }
  await connectSettings(url)
  expect(repository()).toBe(url)
  expect(useSettingsSync.getState().error).toBe("No access")
})

test("another computer's push is merged and tried again", async () => {
  let isFirst = true
  during = (command) => {
    if (command !== "write_synced_settings" || !isFirst) return
    isFirst = false
    server.content = '{"followUps":"queue"}'
    server.commit += 1
  }
  await connectSettings(url)
  expect(usePreferences.getState().followUps).toBe("queue")
  expect(file()).toMatchObject({ followUps: "queue", showCat: true })
})

test("a change undone during a push reaches the repository too", async () => {
  await connectSettings(url)
  usePreferences.setState({ showCat: false })
  during = (command) => {
    if (command !== "write_synced_settings") return
    during = undefined
    usePreferences.setState({ showCat: true })
  }
  await syncSettings()
  expect(file().showCat).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 1700))
  expect(file().showCat).toBe(true)
})
