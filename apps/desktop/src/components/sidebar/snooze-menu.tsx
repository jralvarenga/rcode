import {
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@repo/ui/components/context-menu"
import { AlarmClock, AlarmClockOff, CalendarClock } from "lucide-react"

import { snoozeChats, wakeChats } from "@/lib/chat/organize"
import { formatSnooze, isSnoozed, snoozeChoices } from "@/lib/chat/snooze"
import { openSnoozeDialog } from "@/lib/chat/snooze-dialog"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: Pick<
    ListedChat,
    "id" | "snoozedUntil" | "archivedAt" | "settledAt" | "isUnsent"
  >
  /** False in a menu whose items have none. */
  hasIcons?: boolean
}

/**
 * The menu items that snooze a chat, each with the time it comes back. A
 * snoozed one offers to wake it now or to change when.
 */
export function SnoozeMenu({ chat, hasIcons = true }: Props) {
  const { id, archivedAt, isUnsent } = chat
  if (archivedAt || isUnsent) return null
  const now = new Date()
  const isAway = isSnoozed(chat)
  return (
    <>
      {isAway && (
        <ContextMenuItem onSelect={() => wakeChats([id], true)}>
          {hasIcons && <AlarmClockOff />}
          Wake now
        </ContextMenuItem>
      )}
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          {hasIcons && (isAway ? <CalendarClock /> : <AlarmClock />)}
          {isAway ? "Change time" : "Snooze"}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-56">
          {snoozeChoices(now).map(({ id: choice, label, until }) => (
            <ContextMenuItem
              key={choice}
              onSelect={() => snoozeChats([id], until)}
            >
              {label}
              <ContextMenuShortcut>
                {formatSnooze(until, now)}
              </ContextMenuShortcut>
            </ContextMenuItem>
          ))}
          <ContextMenuItem onSelect={() => openSnoozeDialog(id)}>
            Pick a date and time…
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  )
}
