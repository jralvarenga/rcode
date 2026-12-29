import { toast } from "@repo/ui/components/toast"
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { agentProviders } from "@/lib/agents/providers"
import { errorMessage } from "@/lib/errors"
import {
  fetchImportableSessions,
  fetchKnownModels,
  importSession,
} from "@/lib/session-import/sessions"
import type {
  ImportableSession,
  ImportableSessions,
} from "@/models/agents/session-import"
import type { AgentId, ChatModel } from "@/models/chat"

const KEY = "importable-sessions"

type ProviderSessions = {
  id: AgentId
  /** Missing while they are read, or when they couldn't be. */
  found: ImportableSessions | undefined
  isLoading: boolean
  isError: boolean
  refetch: () => Promise<{ error: unknown }>
}

/** The conversations of every provider's CLI, the latest first. */
export function useImportableSessions(): {
  sessions: ImportableSession[]
  providers: ProviderSessions[]
} {
  const results = useQueries({
    queries: agentProviders.map(({ id, name }) => ({
      queryKey: [KEY, id],
      queryFn: () => fetchImportableSessions(id),
      enabled: isTauri(),
      meta: { errorTitle: `Couldn’t read ${name}’s conversations` },
    })),
  })
  const providers = agentProviders.flatMap(({ id }, index) => {
    const result = results[index]
    if (!result) return []
    const { data: found, isLoading, isError, refetch } = result
    return [{ id, found, isLoading, isError: isError && !found, refetch }]
  })
  const sessions = providers
    .flatMap(({ id, found }) =>
      (found?.sessions ?? []).map((session) => ({ ...session, agent: id }))
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return { sessions, providers }
}

/** Imports conversations one by one. One that fails doesn't stop the rest. */
export function useImportSessions() {
  const client = useQueryClient()
  return useMutation({
    meta: { errorTitle: "Couldn’t import every chat" },
    mutationFn: async (sessions: readonly ImportableSession[]) => {
      const models = new Map<AgentId, Promise<ChatModel[]>>()
      const failures: string[] = []
      for (const session of sessions) {
        const { agent, title } = session
        const known = models.get(agent) ?? fetchKnownModels(agent)
        models.set(agent, known)
        try {
          const chatId = await importSession(session, await known)
          // Reading the list again can take a while.
          client.setQueryData<ImportableSessions>(
            [KEY, agent],
            (found) =>
              found && {
                ...found,
                sessions: found.sessions.map((other) =>
                  other.id === session.id ? { ...other, chatId } : other
                ),
              }
          )
        } catch (error) {
          failures.push(`${title ?? "Untitled"}: ${errorMessage(error)}`)
        }
      }
      const count = sessions.length - failures.length
      if (count) {
        toast.success(
          count === 1 ? "Imported 1 chat" : `Imported ${count} chats`
        )
      }
      if (failures.length) throw new Error(failures.slice(0, 3).join("\n"))
    },
    onSettled: () => client.invalidateQueries({ queryKey: [KEY] }),
  })
}
