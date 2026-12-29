import { fetchAgentModels } from "@/lib/agents/connection"
import { flushHistory, startHistory } from "@/lib/chat/history"
import { agentNames, resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { pickModels, toConversation } from "@/lib/session-import/conversation"
import {
  type ImportableSession,
  type ImportableSessions,
  importableSessionsSchema,
  transcriptSchema,
} from "@/models/agents/session-import"
import type { AgentId, ChatModel } from "@/models/chat"

/** Lists the conversations a provider's CLI has on this computer (FR-AG-8). */
export function fetchImportableSessions(
  id: AgentId
): Promise<ImportableSessions> {
  return callDesktop("importable_sessions", { id }, importableSessionsSchema)
}

/** Lists a provider's models, or none when its CLI can't say. */
export function fetchKnownModels(agent: AgentId): Promise<ChatModel[]> {
  return fetchAgentModels(agent).catch(() => [])
}

/** Brings a conversation in as a chat, and returns the chat's id. */
export async function importSession(
  session: ImportableSession,
  models: readonly ChatModel[]
): Promise<string> {
  const { agent, id, folder, worktree } = session
  const transcript = await callDesktop(
    "read_importable_session",
    { id: agent, session: id, folder: worktree ?? folder },
    transcriptSchema
  )
  if (!transcript.steps.some(({ type }) => type === "prompt")) {
    throw new Error("There are no messages in it.")
  }
  const picked = pickModels(session, transcript.model, models)
  if (!picked) {
    throw new Error(`Sign in to ${agentNames[agent]} first.`)
  }
  await startHistory()
  // The list can be from before it was imported.
  const known = Object.values(useChatStore.getState().chats).find(
    ({ importedFrom }) =>
      importedFrom?.agent === agent && importedFrom.id === id
  )
  if (known) return known.id
  const chat = toConversation({
    session,
    transcript,
    ...picked,
    effort: resolveEffort(picked.model, undefined),
    access: usePreferences.getState().access,
    now: Date.now(),
  })
  useChatStore.setState(({ chats }) => ({
    chats: { ...chats, [chat.id]: chat },
  }))
  // One that isn't saved would be offered again, and go missing at a restart.
  await flushHistory()
  return chat.id
}
