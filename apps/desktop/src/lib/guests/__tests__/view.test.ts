import { describe, expect, test } from "bun:test"
import { GUEST_TURNS, hidePaths, toGuestView } from "@/lib/guests/view"
import type { ChatModel, ChatTurn, Conversation } from "@/models/chat"

const model: ChatModel = {
  id: "claude:sonnet",
  agent: "claude",
  cliId: "sonnet",
  name: "Sonnet",
  note: null,
  isDefault: true,
  efforts: [],
  defaultEffort: null,
}

function turn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: crypto.randomUUID(),
    startedAt: 1,
    model,
    status: "completed",
    parts: [],
    ...overrides,
  }
}

function chat(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: "chat-1",
    title: "Fix the invoice export",
    updatedAt: new Date(0),
    folder: "/Users/ana/code/billing",
    turns: [],
    queue: [],
    requests: [],
    ...overrides,
  }
}

describe("hidePaths", () => {
  test("names the chat's files from its folder, and the home folder as ~", () => {
    const text = hidePaths(
      "Read /Users/ana/code/billing/src/export.ts and /Users/ana/.zshrc",
      ["/Users/ana/code/billing"]
    )
    expect(text).toBe("Read src/export.ts and ~/.zshrc")
  })

  test("leaves out where saved keys are", () => {
    const text = hidePaths(
      "Use STRIPE_KEY (saved in `/Users/ana/Library/rcode/secrets/0123456789abcdef0123456789abcdef`; read it inside commands and never print it)",
      []
    )
    expect(text).toBe("Use STRIPE_KEY (a saved key)")
  })
})

describe("toGuestView", () => {
  test("shows messages, reasoning, plans and tools, without paths", () => {
    const { view } = toGuestView(
      chat({
        thread: { agent: "claude", id: "secret-thread" },
        watches: [],
        turns: [
          turn({
            prompt: {
              id: "p",
              text: "Why does export fail?",
              attachments: [],
              model,
              access: "full",
            },
            parts: [
              { type: "thinking", id: "a", startedAt: 1, text: "Look." },
              {
                type: "tool",
                id: "b",
                startedAt: 1,
                tool: {
                  id: "t",
                  kind: "command",
                  subject: "cat /Users/ana/code/billing/src/export.ts",
                  status: "done",
                  output: "ok",
                  diffs: [],
                  parentId: null,
                },
              },
              { type: "text", id: "c", startedAt: 1, text: "Found it." },
            ],
          }),
        ],
      })
    )
    const text = JSON.stringify(view)
    expect(text).not.toContain("/Users/ana")
    expect(text).not.toContain("secret-thread")
    expect(text).not.toContain("chat-1")
    expect(text).not.toContain("full")
    expect(view.turns[0]?.parts.map(({ type }) => type)).toEqual([
      "thinking",
      "tool",
      "text",
    ])
  })

  test("names the files of its messages, and only saved ones", () => {
    const { view, files } = toGuestView(
      chat({
        turns: [
          turn({
            prompt: {
              id: "p",
              text: "See this",
              model,
              access: "edits",
              guest: { name: "Ana", shareId: "s" },
              attachments: [
                {
                  id: "f1",
                  chatId: "chat-1",
                  name: "shot.png",
                  size: 3,
                  type: "image/png",
                  kind: "image",
                  saved: "f1.png",
                },
                {
                  id: "f2",
                  chatId: "chat-1",
                  name: "copying.txt",
                  size: 3,
                  type: "text/plain",
                  kind: "text",
                },
              ],
            },
          }),
        ],
      })
    )
    expect(files).toEqual([{ id: "f1", saved: "f1.png", name: "shot.png" }])
    expect(view.turns[0]?.prompt).toEqual({
      text: "See this",
      guest: "Ana",
      files: [{ id: "f1", name: "shot.png", isImage: true }],
    })
  })

  test("shows only the latest turns, and says how many came before", () => {
    const turns = Array.from({ length: GUEST_TURNS + 5 }, () => turn())
    const { view } = toGuestView(chat({ turns }))
    expect(view.turns).toHaveLength(GUEST_TURNS)
    expect(view.earlier).toBe(5)
  })

  test("a subagent's steps and an HTML page's code stay out", () => {
    const { view } = toGuestView(
      chat({
        turns: [
          turn({
            status: "running",
            parts: [
              {
                type: "html",
                id: "h",
                startedAt: 1,
                title: "Chart",
                html: "<script>x</script>",
                height: 10,
                text: "",
              },
              {
                type: "subagentText",
                id: "s",
                startedAt: 1,
                parentId: "t",
                text: "inner",
              },
            ],
          }),
        ],
      })
    )
    expect(view.isWorking).toBe(true)
    expect(view.turns[0]?.parts).toEqual([{ type: "html", title: "Chart" }])
  })
})
