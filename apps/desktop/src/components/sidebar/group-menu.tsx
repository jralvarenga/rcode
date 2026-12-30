import {
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@repo/ui/components/context-menu"
import { Layers, Plus, Ungroup } from "lucide-react"
import { openGroupDialog } from "@/lib/chat/group-dialog"
import { addToGroup, removeFromGroup, useGroupStore } from "@/lib/chat/groups"
import { showError } from "@/lib/errors"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
}

/**
 * The chat menu's Group item: the groups to put it in, sorted by name as in
 * T3 Code, taking it out of its own, and making a new one with it.
 */
export function GroupMenu({ chat: { id, groupId } }: Props) {
  const groups = useGroupStore((state) => state.groups)
  const named = groups.toSorted((a, b) => a.name.localeCompare(b.name))

  function join(target: string): void {
    try {
      addToGroup([id], target)
    } catch (error) {
      showError(error, "Couldn’t add the chat to the group")
    }
  }

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Layers />
        Group
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="max-w-64">
        {named.map((group) => (
          <ContextMenuCheckboxItem
            checked={group.id === groupId}
            key={group.id}
            onCheckedChange={(checked) =>
              checked ? join(group.id) : removeFromGroup([id])
            }
          >
            <span className="truncate">{group.name}</span>
          </ContextMenuCheckboxItem>
        ))}
        {named.length > 0 && <ContextMenuSeparator />}
        <ContextMenuItem onSelect={() => openGroupDialog({ chatIds: [id] })}>
          <Plus />
          New group…
        </ContextMenuItem>
        {groupId && (
          <ContextMenuItem onSelect={() => removeFromGroup([id])}>
            <Ungroup />
            Remove from group
          </ContextMenuItem>
        )}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
