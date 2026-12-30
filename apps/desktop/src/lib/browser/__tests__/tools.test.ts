import { afterAll, beforeEach, expect, test } from "bun:test"

import type { Caller } from "@/lib/orchestration/tool"
import type { Conversation } from "@/models/chat"

/** The desktop app, without the Rust side, which these tools never reach. */
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async () => null,
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const { useHost } = await import("@/lib/host/host")
const { addTab, useBrowserStore } = await import("@/lib/browser/store")
const { browserTools } = await import("@/lib/browser/tools")

function caller(chatId: string, prompt: Record<string, unknown> = {}): Caller {
  const turn = { id: "t1", prompt: { text: "Open it", ...prompt } }
  const chat = { id: chatId, turns: [turn] }
  return {
    chat: chat as unknown as Conversation,
    turnId: "t1",
    askedId: "t1",
    own: { model: undefined, effort: undefined, access: "edits" },
  } as unknown as Caller
}

function run(name: string, input: unknown, from: Caller): Promise<unknown> {
  const found = browserTools.find((tool) => tool.name === name)
  if (!found) throw new Error(`No tool ${name}`)
  return found.run(input, from)
}

beforeEach(() => {
  useBrowserStore.setState({ tabs: [], current: {}, recent: [] })
  useHost.setState({ computer: undefined })
})

test("a chat's agent sees and closes only its own pages", async () => {
  const mine = addTab("chat-a", "https://a.dev/")
  const theirs = addTab("chat-b", "https://b.dev/")
  expect(await run("preview_status", {}, caller("chat-a"))).toMatchObject({
    currentTabId: mine,
    tabs: [{ tabId: mine, url: "https://a.dev/" }],
  })
  await expect(
    run("preview_close", { tabId: theirs }, caller("chat-a"))
  ).rejects.toThrow("no browser tab with that id")
  expect(useBrowserStore.getState().tabs.map(({ id }) => id)).toContain(theirs)
})

test("a guest's message can't drive the browser", async () => {
  addTab("chat-a", "https://a.dev/")
  const guest = caller("chat-a", { guest: { name: "Sam" } })
  await expect(run("preview_status", {}, guest)).rejects.toThrow("guest")
})

test("work the person didn't ask for can't drive the browser", async () => {
  addTab("chat-a", "https://a.dev/")
  for (const kind of ["outside", "workflow", "chat"]) {
    const from = caller("chat-a", { sentBy: { kind } })
    await expect(run("preview_snapshot", {}, from)).rejects.toThrow(
      "Only the person"
    )
  }
})

test("a window showing another computer uses the same chat ownership rules", async () => {
  useHost.setState({ computer: { id: "vps", name: "vps" } })
  const mine = addTab("chat-a", "https://a.dev/")
  const theirs = addTab("chat-b", "https://b.dev/")
  expect(await run("preview_status", {}, caller("chat-a"))).toMatchObject({
    currentTabId: mine,
    tabs: [{ tabId: mine, url: "https://a.dev/" }],
  })
  await expect(
    run("preview_close", { tabId: theirs }, caller("chat-a"))
  ).rejects.toThrow("no browser tab with that id")
})
