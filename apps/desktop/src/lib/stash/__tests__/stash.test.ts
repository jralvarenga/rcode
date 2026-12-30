import { afterAll, beforeEach, expect, test } from "bun:test"

type Call = { command: string; chatId?: string; name?: string }

const calls: Call[] = []
const stored = new Map<string, string>()
/** The files Rust keeps, by `<chat>/<name>`. */
const files = new Map<string, Uint8Array>()
let isStorageFull = false
const KEY = "ghp_Ab12CdEFgh34IJklMN56opQRst78UVwxYZ90"

function headerOf(options: unknown, name: string): string | undefined {
  const headers = (options as { headers?: Record<string, string> } | undefined)
    ?.headers
  const value = headers?.[name]
  return value === undefined ? undefined : decodeURIComponent(value)
}

/** Stands in for Rust and the webview's storage. */
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (isStorageFull && key === "rcode-prompt-stash") {
        throw new DOMException("Full", "QuotaExceededError")
      }
      stored.set(key, value)
    },
    removeItem: (key: string) => stored.delete(key),
  },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: unknown, options: unknown) => {
      if (command === "load_history") {
        return { chats: [], projects: [], drafts: [] }
      }
      if (command === "save_attachment") {
        const chatId = headerOf(options, "chat-id") ?? ""
        const name = headerOf(options, "file-name") ?? ""
        calls.push({ command, chatId, name })
        files.set(`${chatId}/${name}`, new Uint8Array(args as ArrayBuffer))
        return name
      }
      const { chatId, name } = (args ?? {}) as Call
      calls.push({ command, chatId, name })
      if (command === "read_attachment") {
        const bytes = files.get(`${chatId}/${name}`)
        if (!bytes) throw `${name} couldn't be read.`
        return bytes.slice().buffer
      }
      if (command === "delete_attachment") files.delete(`${chatId}/${name}`)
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
const { addDraftFiles, addLineComment, changeDraft } = await import(
  "@/lib/chat/drafts"
)
const { flushHistory, startHistory } = await import("@/lib/chat/history")
const { addPastedSecrets, removePastedSecret } = await import(
  "@/lib/secrets/pasted"
)
const { MAX_STASHED } = await import("@/lib/stash/entries")
const { deleteStash, restoreStash, stashDraft, stashOrRestore, useStash } =
  await import("@/lib/stash/stash")

await startHistory()

function draftOf(chatId: string) {
  return useChatStore.getState().drafts[chatId]
}

/** Lets the copies made when files were added finish. */
async function settle(): Promise<void> {
  await Bun.sleep(20)
}

function filesOf(chatId: string): string[] {
  return [...files.keys()].filter((key) => key.startsWith(`${chatId}/`))
}

beforeEach(() => {
  calls.length = 0
  isStorageFull = false
  useStash.setState({ entries: [], menuFor: undefined })
  stored.delete("rcode-prompt-stash")
})

test("stashing keeps the prompt and its files, and empties the composer", async () => {
  changeDraft("chat-a", {
    text: "Fix the login form",
    model: { agent: "claude", id: "opus" } as never,
  })
  addDraftFiles("chat-a", [new File(["trace"], "trace.log")])
  addLineComment("chat-a", {
    id: "c1",
    place: "changes",
    path: "src/login.ts",
    label: "login.ts:4",
    text: "This throws",
    quote: "submit()",
    language: "ts",
    index: 0,
  } as never)
  await settle()

  expect(await stashDraft("chat-a")).toBe(true)
  await settle()

  const [entry] = useStash.getState().entries
  expect(entry?.text).toBe("Fix the login form")
  expect(entry?.lineComments?.map(({ id }) => id)).toEqual(["c1"])
  expect(entry?.attachments[0]?.chatId).toBe(`stash-${entry?.id}`)
  expect(filesOf(`stash-${entry?.id}`)).toHaveLength(1)
  // The chat's own copy went with the draft's file.
  expect(filesOf("chat-a")).toEqual([])
  expect(
    JSON.parse(stored.get("rcode-prompt-stash") ?? "{}").entries
  ).toHaveLength(1)

  const draft = draftOf("chat-a")
  expect(draft?.text).toBe("")
  expect(draft?.attachments).toEqual([])
  expect(draft?.lineComments ?? []).toEqual([])
  // The choices made for the chat stay.
  expect(draft?.model?.id).toBe("opus")
})

test("it comes back in another chat, after the first one is gone", async () => {
  changeDraft("chat-b", { text: "Draft the release notes" })
  addDraftFiles("chat-b", [new File(["# Notes"], "notes.md")])
  await settle()
  await stashDraft("chat-b")
  await settle()
  const [entry] = useStash.getState().entries
  // Deleting a chat deletes its folder of attachments.
  for (const key of filesOf("chat-b")) files.delete(key)

  changeDraft("chat-c", { text: "Before that, bump the version." })
  expect(await restoreStash("chat-c", entry?.id ?? "")).toBe(true)
  await settle()

  const draft = draftOf("chat-c")
  expect(draft?.text).toBe(
    "Before that, bump the version.\n\nDraft the release notes"
  )
  expect(draft?.attachments.map(({ chatId, name }) => [chatId, name])).toEqual([
    ["chat-c", "notes.md"],
  ])
  expect(filesOf("chat-c")).toEqual(["chat-c/notes.md"])
  // The stash's copy is deleted with the entry.
  expect(filesOf(`stash-${entry?.id}`)).toEqual([])
  expect(useStash.getState().entries).toEqual([])
})

test("a captured window keeps its app, title and text through the stash", async () => {
  const capture = { app: "Safari", title: "Docs", text: "Sign in" }
  addDraftFiles(
    "chat-capture",
    [new File(["png"], "shot.png", { type: "image/png" })],
    false,
    capture
  )
  await settle()
  await stashDraft("chat-capture")
  await settle()
  const [entry] = useStash.getState().entries
  expect(entry?.attachments[0]?.capture).toEqual(capture)

  expect(await restoreStash("chat-restored", entry?.id ?? "")).toBe(true)
  await settle()
  expect(draftOf("chat-restored")?.attachments[0]?.capture).toEqual(capture)
})

test("pasted keys are never stashed", async () => {
  changeDraft("chat-d", { text: "deploy with" })
  addPastedSecrets("chat-d", [{ name: "GITHUB_TOKEN", value: KEY }])

  await stashOrRestore("chat-d")

  expect(useStash.getState().entries).toEqual([])
  expect(draftOf("chat-d")?.text).toBe("deploy with")
  expect(JSON.stringify([...stored])).not.toContain(KEY)
  const [secret] = (await import("@/lib/secrets/pasted")).pastedSecrets(
    "chat-d"
  )
  if (secret) removePastedSecret("chat-d", secret.id)
})

test("what storage refuses stays in the composer", async () => {
  changeDraft("chat-e", { text: "Keep me" })
  addDraftFiles("chat-e", [new File(["x"], "x.txt")])
  await settle()
  isStorageFull = true
  const before = new Set(files.keys())

  expect(await stashDraft("chat-e")).toBe(false)
  await settle()

  expect(draftOf("chat-e")?.text).toBe("Keep me")
  expect(draftOf("chat-e")?.attachments).toHaveLength(1)
  expect(useStash.getState().entries).toEqual([])
  // The copy made for the stash doesn't stay behind.
  expect([...files.keys()].filter((key) => !before.has(key))).toEqual([])
})

test("⌘S in an empty composer brings back the only one, or opens the menu", async () => {
  changeDraft("chat-f", { text: "One" })
  await stashOrRestore("chat-f")
  expect(draftOf("chat-f")?.text).toBe("")

  await stashOrRestore("chat-f")
  expect(draftOf("chat-f")?.text).toBe("One")
  expect(useStash.getState().entries).toEqual([])

  await stashOrRestore("chat-f")
  changeDraft("chat-f", { text: "Two" })
  await stashOrRestore("chat-f")
  await stashOrRestore("chat-f")
  expect(useStash.getState().entries.map(({ text }) => text)).toEqual([
    "Two",
    "One",
  ])
  expect(useStash.getState().menuFor).toBe("chat-f")
})

test("a full stash refuses, and deleting makes room", async () => {
  const entries = Array.from({ length: MAX_STASHED }, (_, index) => ({
    id: `e${index}`,
    createdAt: index,
    text: `prompt ${index}`,
    attachments: [],
  }))
  useStash.setState({ entries })
  changeDraft("chat-g", { text: "One more" })

  expect(await stashDraft("chat-g")).toBe(false)
  expect(draftOf("chat-g")?.text).toBe("One more")

  deleteStash("e0")
  expect(await stashDraft("chat-g")).toBe(true)
  expect(useStash.getState().entries[0]?.text).toBe("One more")
  expect(useStash.getState().entries).toHaveLength(MAX_STASHED)
})

test("a message sent while its files are copied keeps them", async () => {
  changeDraft("chat-h", { text: "Read this" })
  addDraftFiles("chat-h", [new File(["trace"], "sent.log")])
  await settle()

  const stashing = stashDraft("chat-h")
  // Sending takes the draft, files included.
  changeDraft("chat-h", { text: "", attachments: [] })
  expect(await stashing).toBe(true)
  await settle()

  expect(filesOf("chat-h")).toEqual(["chat-h/sent.log"])
})
