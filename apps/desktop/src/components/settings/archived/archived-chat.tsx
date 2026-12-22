import { Button } from "@repo/ui/components/button"
import { Trash2 } from "lucide-react"
import { useState } from "react"

import { DeleteChatDialog } from "@/components/chat/delete-chat-dialog"
import { useChatActions } from "@/hooks/chat/use-chat-actions"
import { unarchiveChat } from "@/lib/chat/organize"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
}

/** An archived chat, to put back on the list or delete for good. */
export function ArchivedChat({ chat }: Props) {
  const { remove } = useChatActions()
  const projects = useProjectStore((state) => state.projects)
  const [isDeleting, setDeleting] = useState(false)
  const { id, title, folder, archivedAt } = chat
  const date = archivedAt?.toLocaleDateString(undefined, {
    dateStyle: "medium",
  })

  return (
    <li className="flex min-h-16 items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-base leading-6 font-medium">{title}</p>
        <p className="truncate text-muted-foreground">
          {folder ? workplaceName(projects, folder) : "No project"} · Archived{" "}
          {date}
        </p>
      </div>
      <div className="flex shrink-0 gap-1.5">
        <Button onClick={() => unarchiveChat(id)} size="sm" variant="outline">
          Restore
        </Button>
        <Button
          aria-label={`Delete ${title}`}
          className="text-muted-foreground"
          onClick={() => setDeleting(true)}
          size="icon-sm"
          title="Delete"
          variant="ghost"
        >
          <Trash2 />
        </Button>
      </div>
      <DeleteChatDialog
        chat={chat}
        onConfirm={() => void remove(id)}
        onOpenChange={setDeleting}
        open={isDeleting}
      />
    </li>
  )
}
