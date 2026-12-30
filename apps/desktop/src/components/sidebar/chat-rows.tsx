import { AnimatePresence } from "motion/react"
import { useState } from "react"

import { ChatRow } from "@/components/sidebar/chat-row"
import { ShowMore, STEP } from "@/components/sidebar/show-more"
import type { ListedChat } from "@/models/chat"

interface Props {
  chats: readonly ListedChat[]
  /** How many show before anyone asks for more. */
  limit: number
}

/**
 * The first chats of a list, and a button that shows more of them. It must be
 * inside the collapsible panel: closing that unmounts it, which is what brings
 * the list back to its first chats.
 */
export function ChatRows({ chats, limit }: Props) {
  const [shown, setShown] = useState(limit)
  const hidden = chats.slice(shown)

  return (
    <AnimatePresence initial={false}>
      {chats.slice(0, shown).map((chat, index) => (
        <ChatRow key={chat.id} below={chats.slice(index + 1)} chat={chat} />
      ))}
      {hidden.length > 0 && (
        <ShowMore
          hidden={hidden}
          key="show-more"
          onClick={() => setShown(shown + STEP)}
        />
      )}
    </AnimatePresence>
  )
}
