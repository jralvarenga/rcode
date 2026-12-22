import { Button } from "@repo/ui/components/button"
import {
  Archive,
  ArchiveRestore,
  type LucideIcon,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react"

import { pinChat, unarchiveChat } from "@/lib/chat/organize"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  onArchive: () => void
  onDelete: () => void
}

/** The actions a chat's row shows on hover: at most two, for what it is now. */
export function ChatQuickActions({ chat, onArchive, onDelete }: Props) {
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
  return (
    <>
      <Action
        icon={isPinned ? PinOff : Pin}
        label={isPinned ? "Unpin" : "Pin"}
        onClick={() => pinChat(id, !isPinned)}
      />
      <Action
        icon={Archive}
        label={activity ? "Stop and archive" : "Archive"}
        onClick={onArchive}
      />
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
