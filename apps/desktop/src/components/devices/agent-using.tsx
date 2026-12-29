import { Button } from "@repo/ui/components/button"
import { Bot } from "lucide-react"

import { isRunning, useChatStore } from "@/lib/chat/store"
import { takeBack, useDeviceHolders } from "@/lib/devices/holders"

/** Says which chat's agent is using a device, and lets the person stop it. */
export function AgentUsing({
  device,
  chatId,
}: {
  /** Its `deviceKey`. */
  device: string
  /** The chat this shows in, if any. */
  chatId?: string
}) {
  const holder = useDeviceHolders(({ held }) => held[device]?.chatId)
  const title = useChatStore(({ chats }) => {
    const chat = holder ? chats[holder] : undefined
    return isRunning(chat) ? chat?.title : undefined
  })
  if (!holder || title === undefined) return null

  return (
    <div
      className="flex w-full max-w-sm shrink-0 items-center gap-2 rounded-xl border bg-card py-1 pr-1 pl-3 text-xs shadow-sm"
      role="status"
    >
      <Bot aria-hidden="true" className="size-3.5 shrink-0 text-working" />
      <span className="min-w-0 flex-1 truncate">
        {holder === chatId
          ? "The agent is using this device"
          : `Used by “${title}”`}
      </span>
      <Button onClick={() => takeBack(device)} size="xs" variant="ghost">
        Take back
      </Button>
    </div>
  )
}
