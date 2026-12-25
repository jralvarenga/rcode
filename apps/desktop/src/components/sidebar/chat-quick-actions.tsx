import { Button } from "@repo/ui/components/button"
import {
  Archive,
  ArchiveRestore,
  CircleCheck,
  type LucideIcon,
  Pin,
  PinOff,
  Trash2,
  Undo2,
} from "lucide-react"

import { isSettled } from "@/lib/chat/list"
import { pinChat, unarchiveChat, unsettleChat } from "@/lib/chat/organize"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  onArchive: () => void
  onSettle: () => void
  onDelete: () => void
}

/** The actions a chat's row shows on hover: at most two, for what it is now. */
export function ChatQuickActions({
  chat,
  onArchive,
  onSettle,
  onDelete,
}: Props) {
  const { id, isPinned, isUnsent, archivedAt, activity } = chat
  if (isUnsent) {
    return <Action icon={Trash2} label="Delete draft" onClick={onDelete} />
  }
  if (archivedAt) {
    return (
      <>
        <Action
          icon={ArchiveRestore}
          label="Restore"
          onClick={() => unarchiveChat(id)}
        />
        <Action icon={Trash2} label="Delete" onClick={onDelete} />
      </>
    )
  }
  if (isSettled(chat)) {
    return (
      <>
        <Action
          icon={Undo2}
          label="Un-settle"
          onClick={() => unsettleChat(id)}
        />
        <Action icon={Archive} label="Archive" onClick={onArchive} />
      </>
    )
  }
  return (
    <>
      <Action
        icon={isPinned ? PinOff : Pin}
        label={isPinned ? "Unpin" : "Pin"}
        onClick={() => pinChat(id, !isPinned)}
      />
      {activity ? (
        // One at work isn't done, so there is nothing to settle.
        <Action icon={Archive} label="Stop and archive" onClick={onArchive} />
      ) : (
        <Action icon={CircleCheck} label="Settle" onClick={onSettle} />
      )}
    </>
  )
}

interface ActionProps {
  icon: LucideIcon
  label: string
  onClick: () => void
}

function Action({ icon: Icon, label, onClick }: ActionProps) {
  return (
    <Button
      aria-label={label}
      className="size-6 rounded-md text-sidebar-foreground/65 hover:bg-transparent hover:text-sidebar-accent-foreground dark:hover:bg-transparent"
      onClick={onClick}
      size="icon-xs"
      title={label}
      variant="ghost"
    >
      <Icon />
    </Button>
  )
}
