import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SyncedSkill } from "@/models/skills"

/** Stands in for the Rust side and its repositories. */
const server = { content: "{}", commit: 0, pushes: 0 }
/** Runs while a command is on its way, to change something meanwhile. */
let during: ((command: string) => unknown) | undefined
const kept = new Map<string, string>()
/** The skills of this computer, as the Rust side keeps them. */
let skills: Record<string, SyncedSkill & { status: string }> = {}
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
      if (command === "sync_skills") {
        for (const name of args.removed as string[]) delete skills[name]
        for (const [name, wanted] of Object.entries(
          args.wanted as Record<string, SyncedSkill>
        )) {
          // The Rust side refuses what can't be a folder's name.
          if (!name.includes(" ")) {
            skills[name] = { ...wanted, status: "waiting" }
          }
        }
      }
      if (command === "list_skills" || command === "sync_skills") {
        const all = Object.entries(skills).map(([name, skill]) => ({
          ...skill,
          name,
          agents: [],
        }))
        return { skills: all, found: [], agents: [] }
      }
      if (command === "create_settings_repository") return url
      if (command === "folder_remote") {
        const name = String(args.folder).split("/").at(-1)
        return { url: `https://github.com/octocat/${name}.git`, path: null }
      }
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
const { useProjectStore } = await import("@/lib/projects/store")
const before = usePreferences.getState()

afterAll(() => {
  disconnectSettings()
  usePreferences.setState(before, true)
  useProjectStore.setState({ projects: [], isLoaded: false })
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

beforeEach(() => {
  during = undefined
  skills = {}
  disconnectSettings()
  Object.assign(server, { content: "{}", commit: 0, pushes: 0 })
  useSettingsSync.setState({ lastRepository: null })
  useProjectStore.setState({ projects: [], isLoaded: true })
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

const icon = { kind: "symbol", name: "box", color: "blue" } as const
const web = { id: "p", name: "Web", icon, folders: ["/w/web"], createdAt: 1 }
const synced = {
  id: "p",
  name: "Web",
  icon,
  repositories: [{ url: "https://github.com/octocat/web.git" }],
}
const projects = () => useProjectStore.getState().projects

test("projects sync by their remote, and settle in one push", async () => {
  useProjectStore.setState({ projects: [web] })
  await connectSettings(url)
  expect(file().projects).toEqual([synced])
  await syncSettings()
  expect(server.pushes).toBe(1)
})

test("projects wait until they are loaded, and none is taken out", async () => {
  server.content = JSON.stringify({ projects: [synced] })
  useProjectStore.setState({ isLoaded: false })
  await connectSettings(url)
  expect(file().projects).toEqual([synced])
  expect(useSettingsSync.getState().knownProjects).toEqual([])
})

test("a project taken out elsewhere stays here, turned off", async () => {
  useProjectStore.setState({ projects: [web] })
  await connectSettings(url)
  server.content = JSON.stringify({ ...file(), projects: [] })
  server.commit += 1
  await syncSettings()
  expect(projects()).toEqual([{ ...web, isSynced: false }])
  expect(file().projects).toEqual([])
})

test("a settings file that was started over gets the projects back", async () => {
  useProjectStore.setState({ projects: [web] })
  await connectSettings(url)
  server.content = "{}"
  server.commit += 1
  await syncSettings()
  expect(projects()).toEqual([web])
  expect(file().projects).toEqual([synced])
})

test("a project renamed while its remotes are read keeps both changes", async () => {
  useProjectStore.setState({ projects: [web] })
  await connectSettings(url)
  const red = { ...icon, color: "red" }
  server.content = JSON.stringify({
    ...file(),
    projects: [{ ...synced, icon: red }],
  })
  server.commit += 1
  during = (command) => {
    if (command !== "folder_remote") return
    during = undefined
    useProjectStore.setState({ projects: [{ ...web, name: "Shop" }] })
  }
  await syncSettings()
  expect(file().projects).toEqual([{ ...synced, name: "Shop", icon: red }])
  expect(projects()).toMatchObject([{ name: "Shop", icon: red }])
})

test("a change of a project isn't lost when the push fails", async () => {
  useProjectStore.setState({ projects: [web] })
  await connectSettings(url)
  useProjectStore.setState({ projects: [{ ...web, name: "Shop" }] })
  during = (command) => {
    if (command === "write_synced_settings") throw new Error("Offline")
  }
  await syncSettings().catch(() => undefined)
  during = undefined
  await syncSettings()
  expect(file().projects).toEqual([{ ...synced, name: "Shop" }])
  expect(projects()).toMatchObject([{ name: "Shop" }])
})

test("a first push that lost the race makes no second project", async () => {
  useProjectStore.setState({ projects: [web] })
  during = (command) => {
    if (command !== "write_synced_settings") return
    during = undefined
    server.content = JSON.stringify({ projects: [{ ...synced, id: "a" }] })
    server.commit += 1
  }
  await connectSettings(url)
  expect(file().projects).toEqual([{ ...synced, id: "a" }])
})

test("nothing syncs while the window shows another computer", async () => {
  useProjectStore.setState({ projects: [web] })
  await connectSettings(url)
  const { useHost } = await import("@/lib/host/host")
  const { removeSyncedProject } = await import("@/lib/settings/sync")
  useHost.setState({ computer: { id: "x", name: "Studio" } })
  useProjectStore.setState({ projects: [{ ...web, name: "Theirs" }] })
  removeSyncedProject("p")
  await syncSettings()
  useHost.setState({ computer: undefined })
  expect(file().projects).toEqual([synced])
  expect(useSettingsSync.getState().removedProjects).toEqual([])
})

test("a folder only this computer has goes out after a failed push", async () => {
  useProjectStore.setState({
    projects: [{ ...web, folders: ["/w/web", "/w/api"] }],
  })
  server.content = JSON.stringify({ projects: [synced] })
  during = (command) => {
    if (command === "write_synced_settings") throw new Error("Offline")
  }
  await connectSettings(url)
  during = undefined
  await syncSettings()
  const api = { url: "https://github.com/octocat/api.git" }
  expect(file().projects).toEqual([
    { ...synced, repositories: [...synced.repositories, api] },
  ])
})

const design = {
  description: "Draws",
  source: "https://github.com/octocat/skills.git",
  commit: "a".repeat(40),
}

test("a skill removed here leaves the synced settings", async () => {
  skills = { design: { ...design, status: "installed" } }
  await connectSettings(url)
  expect(file().skills).toEqual({ design })
  skills = {}
  await syncSettings()
  expect(file().skills).toEqual({})
})

test("a skill removed on another computer is removed here", async () => {
  skills = { design: { ...design, status: "installed" } }
  await connectSettings(url)
  server.content = JSON.stringify({ ...file(), skills: {} })
  server.commit += 1
  await syncSettings()
  expect(skills).toEqual({})
  expect(file().skills).toEqual({})
})

test("one added on another computer waits here, and stays synced", async () => {
  server.content = JSON.stringify({ skills: { design } })
  await connectSettings(url)
  expect(skills.design?.status).toBe("waiting")
  await syncSettings()
  expect(file().skills).toEqual({ design })
})

test("a skill that can't be removed here isn't put back there", async () => {
  skills = { design: { ...design, status: "installed" } }
  await connectSettings(url)
  server.content = JSON.stringify({ ...file(), skills: {} })
  server.commit += 1
  during = (command) => {
    if (command === "sync_skills") throw new Error("In use")
  }
  await syncSettings().catch(() => undefined)
  expect(useSettingsSync.getState().error).toBe("In use")
  during = undefined
  await syncSettings()
  expect(skills).toEqual({})
  expect(file().skills).toEqual({})
})

test("a skill that can't be removed doesn't hold the settings back", async () => {
  skills = { design: { ...design, status: "installed" } }
  usePreferences.setState({ showCat: true })
  await connectSettings(url)
  server.content = JSON.stringify({ ...file(), skills: {} })
  server.commit += 1
  during = (command) => {
    if (command === "sync_skills") throw new Error("In use")
  }
  usePreferences.setState({ showCat: false })
  await syncSettings().catch(() => undefined)
  expect(useSettingsSync.getState().error).toBe("In use")
  expect(file().showCat).toBe(false)
  expect(file().skills).toEqual({})
})

test("a skill this computer refuses stays for the others", async () => {
  const theirs = { "my skill": design }
  server.content = JSON.stringify({ skills: theirs })
  await connectSettings(url)
  await syncSettings()
  await syncSettings()
  expect(file().skills).toEqual(theirs)
})
