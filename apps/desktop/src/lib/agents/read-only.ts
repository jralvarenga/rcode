import { z } from "zod"

import { answerRequest } from "@/lib/agents/session"
import { callDesktop } from "@/lib/desktop"
import type { SessionEvent } from "@/models/agents/session"

/** Denies permissions and questions for unattended sessions. */
export function denyRequests(sessionId: string, events: SessionEvent[]): void {
  for (const event of events) {
    const id =
      event.type === "permission"
        ? event.request.id
        : event.type === "question" && event.id
    if (id)
      answerRequest(sessionId, id, { type: "deny" }).catch(() => undefined)
  }
}

/** Ends a background session and removes its private workspace. */
export async function removeBackgroundSession(
  sessionId: string
): Promise<void> {
  await callDesktop("delete_chat", { chatId: sessionId }, z.null())
}
