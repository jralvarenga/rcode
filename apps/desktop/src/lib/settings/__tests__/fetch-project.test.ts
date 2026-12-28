import { afterEach, beforeEach, expect, test } from "bun:test"

import type { Project } from "@/models/project"
import type { SyncedProject } from "@/models/synced-project"

const icon = { kind: "symbol", name: "box", color: "blue" } as const
const url = "https://github.com/octocat/web.git"
const entry: SyncedProject = {
  id: "p",
  name: "Web",
  icon,
  repositories: [
    { url, path: "site" },
    { url, path: "docs" },
  ],
  scripts: [{ id: "s", name: "Set up", command: "bun i" }],
}

let cloned: string[] = []
/** The folders on this computer, with their remote. */
let disk: Record<string, { url: string; path: string | null } | null> = {}
const scope = globalThis as {
  isTauri?: boolean
  __TAURI_INTERNALS__?: unknown
  window?: unknown
}
const saved = { isTauri: scope.isTauri, internals: scope.__TAURI_INTERNALS__ }
const hadWindow = "window" in scope
const { addFetched, checkFolders, cloneRemotes } = await import(
  "@/lib/settings/fetch-project"
)
const { useProjectStore } = await import("@/lib/projects/store")
const before = useProjectStore.getState()

beforeEach(() => {
  cloned = []
  disk = {}
  scope.isTauri = true
  if (!hadWindow) scope.window = scope
  scope.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    unregisterCallback() {},
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === "clone_repository") {
        const folder = `${args.parent}/${args.name}`
        const url = String(args.url)
        cloned.push(url)
        disk = {
          [folder]: { url, path: null },
          [`${folder}/site`]: { url, path: "site" },
          [`${folder}/docs`]: { url, path: "docs" },
          ...disk,
        }
        return folder
      }
      if (command === "folder_remote") {
        const folder = String(args.folder)
        if (!(folder in disk)) throw new Error("It isn’t there.")
        return disk[folder]
      }
      return null
    },
  }
  useProjectStore.setState({ projects: [], isLoaded: true })
})

afterEach(() => {
  scope.isTauri = saved.isTauri
  scope.__TAURI_INTERNALS__ = saved.internals
  if (!hadWindow) delete scope.window
  useProjectStore.setState(before, true)
})

const options = { id: "c", parent: "/w", onProgress: () => undefined }

test("two folders of one repository clone it once", async () => {
  const folders = await cloneRemotes(entry.repositories, [], options)
  expect(folders).toEqual(["/w/web/site", "/w/web/docs"])
  expect(cloned).toEqual([url])
})

test("a repository that is here for another folder isn't cloned", async () => {
  const [, docs] = entry.repositories
  if (!docs) throw new Error("No docs")
  disk = { "/w/web/site": { url, path: "site" } }
  disk["/w/web/docs"] = { url, path: "docs" }
  const folders = await cloneRemotes([docs], ["/w/web/site"], options)
  expect(folders).toEqual(["/w/web/docs"])
  expect(cloned).toEqual([])
})

test("only a clone of the project can take its place", async () => {
  disk = { "/w/web/site": { url, path: "site" }, "/w/other": null }
  await checkFolders(["/w/web/site"], entry.repositories)
  await expect(checkFolders(["/w/other"], entry.repositories)).rejects.toThrow(
    "“other” isn’t a clone of"
  )
})

test("a fetched project asks before its scripts run", async () => {
  const project = await addFetched(entry, undefined, ["/w/web/site"])
  expect(project.id).toBe("p")
  expect(project.scripts?.[0]?.isPending).toBe(true)
  expect(useProjectStore.getState().projects).toEqual([project])
})

test("a folder of another project isn't taken from it", async () => {
  const other: Project = {
    id: "q",
    name: "Other",
    icon,
    folders: ["/w/web/site"],
    createdAt: 1,
  }
  useProjectStore.setState({ projects: [other] })
  await expect(addFetched(entry, undefined, ["/w/web/site"])).rejects.toThrow(
    "already belongs to the project “Other”"
  )
})

test("a second try uses what the first one cloned", async () => {
  disk = { "/w/web": { url, path: null } }
  expect(await cloneRemotes([{ url }], [], options)).toEqual(["/w/web"])
  expect(cloned).toEqual([])
})

test("two repositories with one name get a folder each", async () => {
  const other = "https://github.com/hubot/web.git"
  const folders = await cloneRemotes([{ url }, { url: other }], [], options)
  expect(folders).toEqual(["/w/web", "/w/hubot-web"])
  expect(cloned).toEqual([url, other])
})

test("a folder that leads out of the repository is refused", async () => {
  disk = { "/w/web/site": null }
  await expect(
    cloneRemotes([{ url, path: "site" }], [], options)
  ).rejects.toThrow("no folder “site” of its own")
})
