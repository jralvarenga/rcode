import { agentNames } from "@/lib/chat/options"
import type { ChatModel } from "@/models/chat"

/** Splits text into search words, so "gpt 6.2 fast" finds "GPT-6.2 Sol Fast". */
function toWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s-]+/)
    .filter(Boolean)
}

/** Whether every word of the query is in the model's name or provider. */
export function matchesModel(model: ChatModel, query: string): boolean {
  const text = toWords(`${model.name} ${agentNames[model.agent]}`).join(" ")
  return toWords(query).every((word) => text.includes(word))
}
