export type AgentId = "claude" | "openai" | "grok" | "gemini" | "antigravity"

export type Effort = {
  id: string
  label: string
  /** The model id to pass for this effort, when the CLI has one per effort. */
  modelId: string | null
}

export type ChatModel = {
  /** Unique across providers, which can offer the same model. */
  id: string
  agent: AgentId
  /** The id the provider's CLI knows it by. */
  cliId: string
  name: string
  note: string | null
  isDefault: boolean
  efforts: readonly Effort[]
  defaultEffort: string | null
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
  /** Missing when no provider was connected yet. */
  model: ChatModel | undefined
}

export type Chat = {
  id: string
  title: string
  updatedAt: Date
}
