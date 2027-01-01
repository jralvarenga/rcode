import { ReferenceIcon } from "@/components/chat/composer-reference"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import { hasModifier } from "@/lib/platform"
import type { Mention } from "@/models/chat"

interface Props {
  mention: Mention
}

/** Another chat named in a sent message, which a click opens while it's there. */
export function ChatReference({ mention }: Props) {
  const { goTo, openInBackground } = useTabActions()
  const { id, name } = mention
  const isThere = useChatStore(({ chats, saved }) =>
    Boolean(chats[id] ?? saved[id])
  )
  const label = (
    <>
      <ReferenceIcon className="size-3.5" mention={mention} />
      <span className="truncate">{name}</span>
    </>
  )
  if (!isThere) {
    return (
      <span className="inline-flex max-w-full items-center gap-1 align-middle text-link">
        {label}
      </span>
    )
  }
  return (
    <button
      className="inline-flex max-w-full cursor-default items-center gap-1 rounded-sm align-middle text-link outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={(event) => {
        if (hasModifier(event)) openInBackground(id)
        else void goTo(id)
      }}
      title="Open this chat"
      type="button"
    >
      {label}
    </button>
  )
}
