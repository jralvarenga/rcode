import { afterAll, beforeEach, expect, test } from "bun:test"

import type { ChatModel } from "@/models/chat"

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string) => {
      if (command === "agent_status") {
        return { installed: true, auth: "signedIn" }
      }
      if (command === "load_history") {
        return { chats: [], projects: [], drafts: [] }
      }
      if (command === "list_worktrees") return []
      return null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  useChatStore.setState({ chats: {}, saved: {} })
  await settle()
  await flushHistory()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const { queryClient } = await import("@/lib/query-client")
const { agentModelsKey } = await import("@/hooks/agents/use-agent-models")
const { agentStatusOptions } = await import("@/hooks/agents/use-agent-status")
const { flushHistory } = await import("@/lib/chat/history")
const { closeLeftAgents, useChatStore } = await import("@/lib/chat/store")
await closeLeftAgents()
const { usePreferences } = await import("@/lib/chat/preferences")
const { runTool } = await import("@/lib/orchestration/tools")
const { answerOutside, chooseOutsideAccess, describeOutsideTools } =
  await import("@/lib/outside/tools")
const { useProjectStore } = await import("@/lib/projects/store")

const claude = {
  id: "claude:opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  isDefault: true,
  note: null,
  defaultEffort: null,
  efforts: [{ id: "high", label: "High", modelId: null }],
} as unknown as ChatModel

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const getChat = (id: string) => useChatStore.getState().chats[id]

const reader = { id: "g1", name: "Claude Code", level: "read" } as const
const operator = { id: "g2", name: "Codex", level: "edits" } as const

type Answer = { text: string; isError: boolean }

async function ask(
  caller: { id: string; name: string; level: string },
  tool: string,
  input: unknown = {}
): Promise<Answer> {
  return (await answerOutside("call", {
    caller,
    tool,
    arguments: input,
  })) as Answer
}

async function startOne(input: Record<string, unknown> = {}) {
  const answer = await ask(operator, "start_chat", {
    prompt: "Fix the header",
    workspace: "checkout",
    ...input,
  })
  expect(answer.isError).toBe(false)
  return JSON.parse(answer.text) as { chatId: string; isNew: boolean }
}

beforeEach(async () => {
  useChatStore.setState({ chats: {}, saved: {} })
  useProjectStore.setState({
    projects: [
      {
        id: "p1",
        name: "Shop",
        folders: ["/work/shop"],
      } as never,
    ],
  })
  usePreferences.setState({ access: "full" })
  queryClient.setQueryData(agentStatusOptions("claude").queryKey, {
    installed: true,
    auth: "signedIn",
  } as never)
  queryClient.setQueryData(agentModelsKey("claude"), [claude])
  await settle()
})

test("an app that may only read sees and runs only the tools that read", async () => {
  const names = describeOutsideTools("read").map(({ name }) => name)
  expect(names).toEqual([
    "list_projects",
    "list_models",
    "list_chats",
    "read_chat",
    "wait_for_chat",
  ])
  const answer = await ask(reader, "start_chat", { prompt: "Go" })
  expect(answer).toEqual({
    isError: true,
    text: "The person let this app only read.",
  })
  expect(Object.keys(useChatStore.getState().chats)).toEqual([])
})

test("a chat never gets more access than the app was given", async () => {
  expect(() => chooseOutsideAccess("full", "edits")).toThrow("at most")
  expect(chooseOutsideAccess("ask", "edits")).toBe("ask")
  // The person's own default, lowered to what the app may give.
  expect(chooseOutsideAccess(undefined, "edits")).toBe("edits")
  const refused = await ask(operator, "start_chat", {
    prompt: "Go",
    access: "full",
  })
  expect(refused.isError).toBe(true)
  const { chatId } = await startOne({ project: "Shop" })
  const prompt = getChat(chatId)?.turns[0]?.prompt
  expect(prompt?.access).toBe("edits")
  expect(getChat(chatId)?.folder).toBe("/work/shop")
})

test("a chat starts with its project's own settings", async () => {
  useProjectStore.setState(({ projects }) => ({
    projects: projects.map((one) => ({
      ...one,
      settings: { access: "ask" as const },
    })),
  }))
  const inProject = await startOne({ project: "Shop" })
  expect(getChat(inProject.chatId)?.turns[0]?.prompt?.access).toBe("ask")
  const outside = await startOne({})
  expect(getChat(outside.chatId)?.turns[0]?.prompt?.access).toBe("edits")
})

test("only the projects rcode lists", async () => {
  const answer = await ask(operator, "start_chat", {
    prompt: "Go",
    project: "/etc",
  })
  expect(answer.isError).toBe(true)
  expect(answer.text).toContain("has no project")
})

test("the same request id starts one chat, sent by the app", async () => {
  const first = await startOne({ clientRequestId: "r-1" })
  const again = await startOne({ clientRequestId: "r-1" })
  expect(first.isNew).toBe(true)
  expect(again).toMatchObject({ chatId: first.chatId, isNew: false })
  expect(Object.keys(useChatStore.getState().chats)).toHaveLength(1)
  expect(getChat(first.chatId)?.turns[0]?.prompt?.sentBy).toEqual({
    kind: "outside",
    id: operator.id,
    title: operator.name,
    requestId: "r-1",
  })
  // Another app's request ids are its own.
  const other = await ask({ ...operator, id: "g3" }, "start_chat", {
    prompt: "Fix the header",
    workspace: "checkout",
    clientRequestId: "r-1",
  })
  expect(JSON.parse(other.text).isNew).toBe(true)
})

test("a chat that waits for the person is reported, never answered", async () => {
  const { chatId } = await startOne()
  useChatStore.setState((state) => ({
    chats: {
      ...state.chats,
      [chatId]: {
        ...state.chats[chatId],
        requests: [{ id: "q", type: "permission" }],
      } as never,
    },
  }))
  const read = await ask(reader, "read_chat", { chatId })
  expect(JSON.parse(read.text)).toMatchObject({ status: "waiting" })
  expect(read.text).toContain("don't answer it yourself")
  const sent = await ask(operator, "send_to_chat", { chatId, text: "yes" })
  expect(sent.isError).toBe(true)
  expect(sent.text).toContain("Tell them instead")
})

test("a chat an app wrote to last can't hand out work", async () => {
  const { chatId } = await startOne()
  await expect(
    runTool(chatId, "create_chats", { chats: [{ prompt: "More" }] })
  ).rejects.toThrow("Only the person")
})
