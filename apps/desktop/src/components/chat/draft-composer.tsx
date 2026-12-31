import { type ComponentProps, useCallback } from "react"

import { PromptComposer } from "@/components/chat/prompt-composer"
import { changeDraft } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { offeredSuggestion, useSuggestions } from "@/lib/chat/suggestions"

type ComposerProps = ComponentProps<typeof PromptComposer>

interface Props
  extends Omit<
    ComposerProps,
    "text" | "mentions" | "suggestion" | "onTextChange" | "chatId"
  > {
  chatId: string
  /** Whether the agent's guess of the next message shows. */
  showsSuggestion: boolean
  /** Called with every change to what is written. It must stay the same. */
  onWrite: () => void
}

/**
 * The composer of a chat, reading what is written there itself, so typing
 * renders it and nothing else on the page.
 */
export function DraftComposer({
  chatId,
  showsSuggestion,
  onWrite,
  ...props
}: Props) {
  const text = useChatStore(({ drafts }) => drafts[chatId]?.text ?? "")
  const mentions = useChatStore(({ drafts }) => drafts[chatId]?.mentions)
  const offered = useSuggestions((suggestions) => suggestions[chatId])
  const suggestion = useChatStore(({ chats }) =>
    showsSuggestion
      ? offeredSuggestion(offered, chats[chatId], text)
      : undefined
  )
  const handleTextChange = useCallback<ComposerProps["onTextChange"]>(
    (text, mentions) => {
      onWrite()
      changeDraft(chatId, { text, mentions })
    },
    [chatId, onWrite]
  )

  return (
    <PromptComposer
      {...props}
      chatId={chatId}
      mentions={mentions}
      onTextChange={handleTextChange}
      suggestion={suggestion}
      text={text}
    />
  )
}
