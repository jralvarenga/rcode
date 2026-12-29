import { cn } from "@repo/ui/lib/utils"
import { CornerDownRight } from "lucide-react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useScopeName } from "@/hooks/terminal/use-scope-name"
import { hasModifier } from "@/lib/platform"

interface Props {
  chatId: string
  className?: string
}

/** Says which chat a browser tab or a device is from, and opens it. */
export function FromChat({ chatId, className }: Props) {
  const title = useScopeName(chatId)
  const { goTo, openInBackground } = useTabActions()
  if (!title) return null
  return (
    <button
      className={cn(
        "flex min-w-0 cursor-default items-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none",
        className
      )}
      onClick={(event) => {
        if (hasModifier(event)) openInBackground(chatId)
        else void goTo(chatId)
      }}
      title="Open the chat this is from"
      type="button"
    >
      <CornerDownRight aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">From {title}</span>
    </button>
  )
}
