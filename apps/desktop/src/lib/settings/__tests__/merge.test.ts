import { expect, test } from "bun:test"

import {
  mergeSettings,
  parseSettings,
  readSettingsFile,
} from "@/lib/settings/merge"
import type { SyncedSettings } from "@/models/settings-sync"

const model: SyncedSettings["favoriteModels"][number] = {
  id: "claude:opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  note: null,
  isDefault: true,
  efforts: [],
  defaultEffort: null,
}

function settings(changes: Partial<SyncedSettings> = {}): SyncedSettings {
  return {
    theme: "system",
    colorTheme: "rcode",
    themes: {},
    showCat: true,
    sidebarChats: "projects",
    showBrowser: true,
    followUps: "steer",
    suggestions: true,
    editor: null,
    keepAwake: true,
    settleAfterDays: 7,
    settleOnMerge: true,
    resolveConflicts: true,
    reviewGuideInstructions: "",
    newChatsIn: "checkout",
    worktreesFromRemote: false,
    worktreeBranchPrefix: "rcode/",
    newChatDefault: null,
    favoriteModels: [],
    shortcuts: {},
    trackers: {},
    ...changes,
  }
}

const pushed = (file: string | null) => JSON.parse(file ?? "null")

test("an empty repository gets every setting", () => {
  const local = settings({ theme: "dark" })
  const merged = mergeSettings(local, {}, {})
  expect(merged.settings).toEqual(local)
  expect(pushed(merged.file)).toEqual(local)
})

test("the first time, the repository wins", () => {
  const merged = mergeSettings(
    settings({ theme: "dark", showCat: true }),
    {},
    settings({ theme: "light", showCat: false })
  )
  expect(merged.settings).toMatchObject({ theme: "light", showCat: false })
  expect(merged.file).toBeNull()
})

test("changes to different settings on two computers both stay", () => {
  const before = settings()
  const merged = mergeSettings(
    settings({ theme: "dark" }),
    before,
    settings({ followUps: "queue" })
  )
  expect(merged.settings).toEqual(
    settings({ theme: "dark", followUps: "queue" })
  )
  expect(pushed(merged.file)).toEqual(merged.settings)
})

test("a change waits here when it couldn't be pushed", () => {
  const first = mergeSettings(
    settings({ theme: "dark" }),
    settings(),
    settings()
  )
  // The push failed, so only what the repository has is known.
  const again = mergeSettings(first.settings, first.known, settings())
  expect(pushed(again.file).theme).toBe("dark")
})

test("what came from the repository isn't pushed back over a newer change", () => {
  const first = mergeSettings(
    settings({ showCat: false }),
    settings(),
    settings({ theme: "dark" })
  )
  const again = mergeSettings(
    first.settings,
    first.known,
    settings({ theme: "light" })
  )
  expect(again.settings).toMatchObject({ theme: "light", showCat: false })
})

test("taking back a choice reaches the other computers", () => {
  const chosen = settings({ newChatDefault: { model } })
  const cleared = mergeSettings(settings(), chosen, chosen)
  expect(pushed(cleared.file).newChatDefault).toBeNull()
  const other = mergeSettings(chosen, chosen, pushed(cleared.file))
  expect(other.settings.newChatDefault).toBeNull()
})

test("the rest of the file stays", () => {
  const file = { "editor.fontSize": 13, ...settings() }
  const merged = mergeSettings(settings({ theme: "dark" }), settings(), file)
  expect(pushed(merged.file)).toEqual({ ...file, theme: "dark" })
})

test("a value from a newer rcode stays until it's changed here", () => {
  const file = { ...settings(), followUps: "telepathy" }
  const first = mergeSettings(settings(), {}, file)
  expect(first.settings.followUps).toBe("steer")
  expect(first.file).toBeNull()

  const changed = mergeSettings(
    settings({ followUps: "queue" }),
    first.known,
    file
  )
  expect(pushed(changed.file).followUps).toBe("queue")
})

test("the order of a model's fields isn't a change", () => {
  const reversed = Object.fromEntries(Object.entries(model).toReversed())
  const merged = mergeSettings(
    settings({ favoriteModels: [model] }),
    settings({ favoriteModels: [model] }),
    { ...settings(), favoriteModels: [reversed] }
  )
  expect(merged.file).toBeNull()
})

test("access, folders and bad values never come from the file", () => {
  const parsed = parseSettings({
    access: "full",
    projectsFolder: "/",
    worktreeBranchPrefix: "a..b ",
    settleAfterDays: -1,
    theme: "dark",
  })
  expect(parsed).toEqual({ theme: "dark" })
})

test("a file that isn't an object is never replaced", () => {
  expect(readSettingsFile(null)).toEqual({})
  expect(readSettingsFile(" \n")).toEqual({})
  for (const text of ["{", "[]", "null", "1"]) {
    expect(() => readSettingsFile(text)).toThrow("settings.json")
  }
})
