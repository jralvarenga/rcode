import { expect, test } from "bun:test"

import { addPrompt, pickChat } from "@/lib/pull-requests/chats"
import type { ListedChat } from "@/models/chat"

const url = "https://github.com/me/app/pull/7"
const pr = { url, headRef: "feat/it", repository: "me/app" }

const chat = (id: string, extra: Partial<ListedChat> = {}): ListedChat => ({
  id,
  title: id,
  folder: undefined,
  updatedAt: new Date(0),
  ...extra,
})

test("pickChat takes a linked chat first, and a review only when alone", () => {
  const linked = chat("linked", { pullRequests: [{ url }] })
  const newer = chat("newer", {
    pullRequests: [{ url }],
    updatedAt: new Date(1),
  })
  const onBranch = chat("branch", { branch: "feat/it", folder: "/code/app" })
  const review = chat("review", {
    pullRequests: [{ url }],
    updatedAt: new Date(2),
  })
  const pick = (...chats: ListedChat[]) => pickChat(chats, pr, ["review"])?.id

  expect(pick(review, onBranch, linked, newer)).toBe("newer")
  expect(pick(review, onBranch)).toBe("branch")
  expect(pick(review)).toBe("review")
  expect(pick()).toBeUndefined()
})

test("addPrompt keeps what a person wrote", () => {
  const ours = ["About it:\n\n", "Fix it."]
  expect(addPrompt("", "Fix it.", ours)).toBe("Fix it.")
  expect(addPrompt("About it:", "Fix it.", ours)).toBe("Fix it.")
  expect(addPrompt("My note", "Fix it.", ours)).toBe("My note\n\nFix it.")
  expect(addPrompt("About it: why?", "About it:\n\n", ours)).toBe(
    "About it: why?"
  )
})
