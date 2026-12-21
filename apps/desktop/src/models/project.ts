import type { Chat } from "@/models/chat"

export type Project = {
  id: string
  name: string
  recentChats: Chat[]
}
