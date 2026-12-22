import { expect, test } from "bun:test"

import { outlineTurns, plainText } from "@/lib/chat/outline"
import type { ChatModel, ChatTurn, Prompt } from "@/models/chat"

const model = (id: string): ChatModel => ({
  id,
  agent: "claude",
  cliId: id,
  name: id,
  note: null,
  isDefault: false,
  efforts: [],
  defaultEffort: null,
})

const turn = (
  id: string,
  options: { prompt?: Partial<Prompt>; reply?: string; modelId?: string } = {}
): ChatTurn => {
  const used = model(options.modelId ?? "opus")
  return {
    id,
    startedAt: 0,
    model: used,
    status: "completed",
    prompt: options.prompt && {
      id,
      text: "",
      attachments: [],
      model: used,
      access: "ask",
      ...options.prompt,
    },
    parts: options.reply
      ? [{ type: "text", id: `${id}-t`, text: options.reply, startedAt: 0 }]
      : [],
  }
}

test("titles a message by its first line, and previews its reply", () => {
  const [entry] = outlineTurns([
    turn("a", {
      prompt: { text: "\n  Fix the build  \nand the tests" },
      reply: "## Done\n\nThe **build** passes, see [log](https://x.y).",
    }),
  ])
  expect(entry).toMatchObject({
    target: "a",
    title: "Fix the build",
    preview: "Done The build passes, see log.",
  })
})

test("titles a message without text by its files", () => {
  const [entry] = outlineTurns([
    turn("a", {
      prompt: {
        attachments: [
          {
            id: "f",
            chatId: "c",
            name: "Screen Recording.mov",
            size: 1,
            type: "",
            kind: "file",
          },
        ],
      },
    }),
  ])
  expect(entry?.title).toBe("Screen Recording.mov")
})

test("goes to the reply of a turn the agent started by itself", () => {
  const [entry] = outlineTurns([turn("a", { reply: "Background task done" })])
  expect(entry?.target).toBe("a-reply")
  expect(entry?.title).toBe("Continued on its own")
})

test("counts the checkpoint of a model switch as part of its message", () => {
  const entries = outlineTurns([
    turn("a", { prompt: { text: "one" } }),
    turn("b", { prompt: { text: "two" }, modelId: "gpt" }),
  ])
  expect(entries[0]?.items).toEqual(["a", "a-reply"])
  expect(entries[1]?.items).toEqual(["b", "b-reply", "b-checkpoint"])
})

test("drops code blocks and list marks from plain text", () => {
  expect(plainText("- one\n- `two`\n```ts\nconst x = 1\n```\nend")).toBe(
    "one two end"
  )
})

test("keeps underscores inside words, and drops them around emphasis", () => {
  expect(plainText("call foo_bar_baz with _care_ and __force__")).toBe(
    "call foo_bar_baz with care and force"
  )
})

test("previews a failed reply's error as short plain text", () => {
  const failed: ChatTurn = {
    ...turn("a", { prompt: { text: "go" } }),
    status: "failed",
    error: `**Crashed:** ${"x".repeat(400)}`,
  }
  const [entry] = outlineTurns([failed])
  expect(entry?.preview.startsWith("Crashed: x")).toBe(true)
  expect(entry?.preview).toHaveLength(240)
})
