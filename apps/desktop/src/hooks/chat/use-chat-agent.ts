import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { agentIdSchema } from "@/models/agents/connection"
import type { AgentId, ListedChat } from "@/models/chat"
import { chatHeadsSchema } from "@/models/remote"

const modelSchema = z.object({ agent: agentIdSchema })

async function readAgents(): Promise<Map<string, AgentId>> {
  const heads = await callDesktop("chat_heads", {}, chatHeadsSchema)
  const agents = new Map<string, AgentId>()
  for (const { chatId, model } of heads) {
    if (!model) continue
    try {
      agents.set(chatId, modelSchema.parse(JSON.parse(model)).agent)
    } catch {
      // Without it the row only leaves out whose chat it is.
    }
  }
  return agents
}

/**
 * Who answered last in a chat. An open one knows, and the rest are read once,
 * since they can't change without being opened.
 */
export function useChatAgent({ id, agent }: ListedChat): AgentId | undefined {
  const { data } = useQuery({
    queryKey: ["chat-agents"],
    queryFn: readAgents,
    enabled: isTauri(),
    staleTime: Number.POSITIVE_INFINITY,
  })
  return agent ?? data?.get(id)
}
