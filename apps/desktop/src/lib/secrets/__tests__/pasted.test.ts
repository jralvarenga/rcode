import { afterAll, beforeEach, expect, test } from "bun:test"

type Call = { command: string; args: Record<string, unknown> }

/** A made-up key, shaped like one so it's recognized. */
const KEY = "ghp_Ab12CdEFgh34IJklMN56opQRst78UVwxYZ90"
const calls: Call[] = []
const stored = new Map<string, string>()
let isFailing = false

/** Stands in for Rust and the webview's storage, which keep what we check. */
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args })
      if (command === "load_history") {
        return { chats: [], projects: [], drafts: [] }
      }
      if (command === "save_secrets") {
        if (isFailing) throw "The disk is full."
        const names = Object.keys(args.secrets as Record<string, string>)
        return Object.fromEntries(
          names.map((name) => [
            name,
            `/data/secrets/${"0".repeat(31)}${names.indexOf(name)}`,
          ])
        )
      }
      return null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  await flushHistory()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const { useChatStore } = await import("@/lib/chat/store")
const { changeDraft } = await import("@/lib/chat/drafts")
const { flushHistory, startHistory } = await import("@/lib/chat/history")
const { detectSecrets, findSecretReferences } = await import(
  "@/lib/secrets/detect"
)
const { addPastedSecrets, pastedSecrets, sendPastedSecrets } = await import(
  "@/lib/secrets/pasted"
)

await startHistory()

/** Everything that left the page or was kept, except the one save of keys. */
function kept(): string {
  return JSON.stringify([
    calls.filter(({ command }) => command !== "save_secrets"),
    [...stored],
    useChatStore.getState(),
  ])
}

beforeEach(() => {
  calls.length = 0
  isFailing = false
})

test("a pasted key never reaches the draft, the history or storage", async () => {
  const paste = detectSecrets(`deploy with\nGITHUB_TOKEN=${KEY}`)
  expect(paste?.text).toBe("deploy with\n")
  changeDraft("chat-1", { text: paste?.text ?? "" })
  addPastedSecrets(
    "chat-1",
    (paste?.secrets ?? []).map(({ name, value, line }) => ({
      name,
      value,
      line,
    }))
  )
  await Bun.sleep(400)
  await flushHistory()
  expect(calls.some(({ command }) => command === "save_draft")).toBe(true)

  const text = await sendPastedSecrets("chat-1", "deploy with")
  changeDraft("chat-1", { text })
  await Bun.sleep(400)
  await flushHistory()

  expect(kept()).not.toContain(KEY)
  expect(text).not.toContain(KEY)
  expect(findSecretReferences(text).map(({ name }) => name)).toEqual([
    "GITHUB_TOKEN",
  ])
  const saved = calls.find(({ command }) => command === "save_secrets")
  expect(saved?.args.secrets).toEqual({ GITHUB_TOKEN: KEY })
  expect(pastedSecrets("chat-1")).toEqual([])
})

test("a key that can't be saved stays, and nothing is sent", async () => {
  addPastedSecrets("chat-2", [{ name: "STRIPE_KEY", value: KEY }])
  isFailing = true
  await expect(sendPastedSecrets("chat-2", "charge it")).rejects.toThrow(
    "The disk is full."
  )
  expect(pastedSecrets("chat-2").map(({ name }) => name)).toEqual([
    "STRIPE_KEY",
  ])
  expect(kept()).not.toContain(KEY)
})

test("two keys pasted with the same name each keep one", () => {
  addPastedSecrets("chat-3", [
    { name: "TOKEN", value: "a" },
    { name: "TOKEN", value: "b" },
  ])
  expect(pastedSecrets("chat-3").map(({ name }) => name)).toEqual([
    "TOKEN",
    "TOKEN_2",
  ])
})

test("a 1Password reference goes to Rust to be read there", async () => {
  addPastedSecrets("chat-4", [
    { name: "DB_URL", reference: "op://Work/Database/url" },
  ])
  await sendPastedSecrets("chat-4", "")
  const saved = calls.find(({ command }) => command === "save_secrets")
  expect(saved?.args.secrets).toEqual({
    DB_URL: { reference: "op://Work/Database/url" },
  })
})
