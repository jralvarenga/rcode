import { afterAll, beforeEach, expect, test } from "bun:test"

import type { ChatModel, Conversation } from "@/models/chat"
import type { DeviceElement } from "@/models/device"

type Call = { command: string; args: Record<string, unknown> }

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: Call[] = []
let elements: DeviceElement[] = []
let isInstalled = true
let status = "running"
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args })
      if (command === "device_hub_status") return { isInstalled, version: "1" }
      if (command === "list_devices") {
        if (args.platform === "android") throw new Error("No Android SDK")
        return [{ id: "SIM-1", name: "iPhone", runtime: "iOS 27.2", status }]
      }
      if (command === "device_elements") return { elements, isCut: false }
      if (command === "start_device") status = "running"
      if (command === "stop_device") status = "stopped"
      if (command === "agent_status")
        return { installed: true, auth: "signedIn" }
      if (command === "load_history")
        return { chats: [], projects: [], drafts: [] }
      if (command === "list_worktrees") return []
      return null
    },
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

const { usePreferences } = await import("@/lib/chat/preferences")
const { useHost } = await import("@/lib/host/host")
const { startChat, useChatStore } = await import("@/lib/chat/store")
const { useWorkspacePanel } = await import("@/lib/chat/workspace-panel")
const { takeBack, useDeviceHolders } = await import("@/lib/devices/holders")
const { deviceTools } = await import("@/lib/orchestration/device-tools")
const { runTool } = await import("@/lib/orchestration/tools")

const model = {
  id: "claude:opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  isDefault: true,
  note: null,
  defaultEffort: null,
  efforts: [],
} as unknown as ChatModel

const button = (label: string, y: number): DeviceElement => ({
  role: "Button",
  label,
  value: "",
  id: "",
  isEnabled: true,
  x: 0.2,
  y,
  width: 0.2,
  height: 0.1,
})
const newChat = () =>
  startChat({
    title: "Chat",
    prompt: { text: "Go", attachments: [], model, access: "full" },
  } as unknown as Parameters<typeof startChat>[0])
const actions = () =>
  calls
    .filter(({ command }) => command === "control_device")
    .map(({ args }) => args.action)

const changeTurns = (
  id: string,
  change: (turns: Conversation["turns"]) => Conversation["turns"]
) =>
  useChatStore.setState(({ chats }) => {
    const chat = chats[id]
    if (!chat) return {}
    const turns = [...change(chat.turns)]
    return { chats: { ...chats, [id]: { ...chat, turns } } }
  })
/** Starts a reply to a message, the person's unless `more` says otherwise. */
const addTurn = (id: string, turnId: string, more: object = {}) =>
  changeTurns(id, (turns) => {
    const [first] = turns
    if (!first?.prompt) return turns
    return [
      ...turns,
      { ...first, id: turnId, prompt: { ...first.prompt, ...more } },
    ]
  })
const finish = (id: string) =>
  changeTurns(id, (turns) =>
    turns.map((turn) => ({ ...turn, status: "completed" as const }))
  )

beforeEach(() => {
  calls.length = 0
  elements = [button("Save", 0.1), button("Delete", 0.5)]
  isInstalled = true
  status = "running"
  useDeviceHolders.setState({ held: {}, taken: {} })
  usePreferences.setState({ agentsUseDevices: true })
  useHost.setState({ computer: undefined })
})

test("only this computer's own window hands out its devices", async () => {
  const chat = newChat()
  useHost.setState({ computer: { id: "laptop", name: "Laptop" } })
  for (const name of ["device_list", "device_open"]) {
    await expect(runTool(chat, name, {})).rejects.toThrow("Devices only work")
  }
  expect(calls.some(({ command }) => command === "list_devices")).toBe(false)
})

test("only the tools that change nothing skip the question", () => {
  const reading = deviceTools.filter(({ isReadOnly }) => isReadOnly)
  expect(reading.map(({ name }) => name)).toEqual([
    "device_list",
    "device_snapshot",
    "device_screenshot",
  ])
})

test("opens a device, shows it in its chat and taps what it saw", async () => {
  const chat = newChat()
  expect(await runTool(chat, "device_open", {})).toMatchObject({
    deviceId: "SIM-1",
    status: "running",
  })
  expect(useWorkspacePanel.getState().withDevice).toContain(chat)
  expect(await runTool(chat, "device_snapshot", {})).toMatchObject({
    elements: [
      'e1 Button "Save" at 0.30,0.15',
      'e2 Button "Delete" at 0.30,0.55',
    ],
  })
  // The list moved a little, and the tap follows.
  elements = [button("Delete", 0.6)]
  await runTool(chat, "device_tap", { ref: "e2" })
  expect(actions()).toEqual([
    { kind: "tap", x: 0.30000000000000004, y: 0.65, holdMs: 0 },
  ])
})

test("never taps what took the place of something that is gone", async () => {
  const chat = newChat()
  await runTool(chat, "device_open", {})
  await runTool(chat, "device_snapshot", {})
  elements = [button("Delete", 0.1)]
  await expect(runTool(chat, "device_tap", { ref: "e1" })).rejects.toThrow(
    "isn't on the screen anymore"
  )
  await expect(runTool(chat, "device_tap", { ref: "e9" })).rejects.toThrow(
    "has no e9"
  )
  await expect(runTool(chat, "device_tap", { x: 0.5 })).rejects.toThrow()
  await expect(runTool(chat, "device_tap", { x: 2, y: 0 })).rejects.toThrow()
  expect(actions()).toEqual([])
})

test("needs the device opened, live devices set up and the person's leave", async () => {
  const chat = newChat()
  await expect(
    runTool(chat, "device_press", { button: "home" })
  ).rejects.toThrow("device_open")
  isInstalled = false
  await expect(runTool(chat, "device_open", {})).rejects.toThrow("set up")
  expect(calls.some(({ command }) => command === "install_device_hub")).toBe(
    false
  )
  usePreferences.setState({ agentsUseDevices: false })
  for (const { name } of deviceTools) {
    const input = {
      device_swipe: { x: 0, y: 0, toX: 1, toY: 1 },
      device_type: { text: "a" },
      device_press: { button: "home" },
    }[name]
    await expect(runTool(chat, name, input ?? {})).rejects.toThrow(
      "doesn't let agents use devices"
    )
  }
})

test("one working chat has a device at a time", async () => {
  const [first, second] = [newChat(), newChat()]
  await runTool(first, "device_open", {})
  await expect(runTool(second, "device_open", {})).rejects.toThrow(
    "another chat"
  )
  await runTool(first, "device_close", {})
  await runTool(second, "device_open", {})
  await expect(
    runTool(first, "device_press", { button: "home" })
  ).rejects.toThrow("device_open")
})

test("a device the person took back stays theirs until they write again", async () => {
  const chat = newChat()
  await runTool(chat, "device_open", {})
  takeBack("ios:SIM-1")
  for (const [name, input] of [
    ["device_press", { button: "home" }],
    ["device_open", {}],
  ] as const) {
    await expect(runTool(chat, name, input)).rejects.toThrow("took this device")
  }
  expect(actions()).toEqual([])
  // A watch or another agent starting a reply isn't the person asking.
  addTurn(chat, "woken", { watch: { id: "w", title: "Checks", events: [] } })
  await expect(runTool(chat, "device_open", {})).rejects.toThrow("took this")
  addTurn(chat, "sent", { sentBy: { kind: "chat", id: "x", title: "X" } })
  await expect(runTool(chat, "device_open", {})).rejects.toThrow("took this")
  addTurn(chat, "next")
  await runTool(chat, "device_open", {})
  await runTool(chat, "device_press", { button: "home" })
  expect(actions()).toEqual([{ kind: "press", button: "home" }])
})

test("only turns off a device it turned on", async () => {
  const chat = newChat()
  await runTool(chat, "device_open", {})
  await expect(
    runTool(chat, "device_close", { shutdown: true })
  ).rejects.toThrow("leave it on")
  await runTool(chat, "device_close", {})
  status = "stopped"
  await runTool(chat, "device_open", {})
  await runTool(chat, "device_close", { shutdown: true })
  expect(status).toBe("stopped")
})

test("a chat that is done leaves its device free for the next one", async () => {
  status = "stopped"
  const [first, second] = [newChat(), newChat()]
  await runTool(first, "device_open", {})
  finish(first)
  expect(await runTool(second, "device_list", {})).toMatchObject({
    devices: [{ deviceId: "SIM-1", usedBy: undefined }],
  })
  await runTool(second, "device_open", {})
  // The other chat turned it on, so it isn't this one's to turn off.
  await expect(
    runTool(second, "device_close", { shutdown: true })
  ).rejects.toThrow("leave it on")
})

test("showing a device leaves other panels and what is being read alone", () => {
  const { select, showDevice } = useWorkspacePanel.getState()
  select("a", "changes")
  showDevice("a")
  showDevice("b")
  expect(useWorkspacePanel.getState()).toMatchObject({
    selection: { scope: "a", view: "changes" },
  })
  expect(useWorkspacePanel.getState().withDevice).not.toContain("a")
  expect(useWorkspacePanel.getState().withDevice).toContain("b")
  // Closing it puts it away until the agent opens one again.
  select("b", "closed")
  expect(useWorkspacePanel.getState().withDevice).not.toContain("b")
})
