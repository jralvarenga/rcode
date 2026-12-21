export type AgentId =
  "claude" | "openai" | "cursor" | "grok" | "gemini" | "antigravity"

export type Effort = "Low" | "Medium" | "High" | "Extra high" | "Max"

export type ChatModel = {
  id: string
  agent: AgentId
  name: string
  efforts: readonly Effort[]
}

export type ChatAttachment = {
  id: string
  file: File
  kind: "image" | "text" | "pdf" | "file"
  url?: string
}

export type ChatMessage = {
  id: string
  text: string
  attachments: ChatAttachment[]
  model: ChatModel
}

export type Chat = {
  id: string
  title: string
  updatedAt: Date
}
