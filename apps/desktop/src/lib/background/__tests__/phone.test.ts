import { expect, test } from "bun:test"

import { listPhoneActivity } from "@/lib/background/work"
import type { ChatTurn, Conversation } from "@/models/chat"
import type { Project } from "@/models/project"

const project = {
  id: "p",
  name: "rcode",
  folders: ["/Users/me/rcode"],
} as unknown as Project

const turn = (status: ChatTurn["status"]) =>
  ({
    id: "t",
    status,
    parts: [],
    startedAt: 1,
    endedAt: status === "running" ? undefined : 2,
    prompt: {
      id: "p",
      text: "Remove the secret from config.ts",
      attachments: [],
      model: { name: "GPT-5" },
    },
  }) as unknown as ChatTurn

const chat = (
  id: string,
  folder: string | undefined,
  status: ChatTurn["status"]
) =>
  ({
    id,
    title: "Fix the login",
    folder,
    turns: [turn(status)],
    queue: [],
    requests: [],
  }) as unknown as Conversation

test("sends only the title, the project's name, the model and the phase", () => {
  const chats = {
    a: chat("a", "/Users/me/rcode", "completed"),
    b: chat("b", "/Users/me/elsewhere", "running"),
    c: chat("c", undefined, "interrupted"),
  }
  expect(listPhoneActivity(chats, [project])).toEqual([
    {
      chatId: "a",
      title: "Fix the login",
      project: "rcode",
      model: "GPT-5",
      phase: "completed",
      endedAt: 2,
    },
    // A folder's name is part of a path.
    {
      chatId: "b",
      title: "Fix the login",
      project: "",
      model: "GPT-5",
      phase: "running",
    },
  ])
  const words = JSON.stringify(listPhoneActivity(chats, [project]))
  expect(words).not.toContain("secret")
  expect(words).not.toContain("/Users")
})
