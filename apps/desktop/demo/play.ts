import { openChat, startHistory } from "@/lib/chat/history"
import { sendPrompt, useChatStore } from "@/lib/chat/store"
import type { ChatModel } from "@/models/chat"

import { models } from "./data/models"
import { prompts } from "./scripts"

/** Sends a chat its message as if the person had written it. */
async function send(
  chatId: keyof typeof prompts,
  model: ChatModel
): Promise<void> {
  await openChat(chatId)
  const { folder } = useChatStore.getState().chats[chatId] ?? {}
  sendPrompt(chatId, folder, {
    id: crypto.randomUUID(),
    text: prompts[chatId],
    attachments: [],
    model,
    effort: "high",
    access: "full",
  })
}

/** Resolves once the frame is on screen, which is when it's worth playing. */
function isSeen(): Promise<void> {
  return new Promise((resolve) => {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      resolve()
    })
    observer.observe(document.body)
  })
}

/** Tells the page around it to show the frame, then sets the agents to work. */
export async function startPlaying(): Promise<void> {
  await startHistory()
  await document.fonts.ready
  window.parent.postMessage("rcode-demo-ready", window.location.origin)
  await isSeen()
  await send("orders", models.grok)
  await send("checkout", models.opus)
  // Long enough to see the chat before it goes on.
  await new Promise((resolve) => setTimeout(resolve, 1200))
  await send("shipping", models.opus)
}
