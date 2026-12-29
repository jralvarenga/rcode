import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { cn } from "@repo/ui/lib/utils"
import { useId, useState } from "react"

import { projectColorClass } from "@/components/projects/project-glyph"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { closeGroupDialog, useGroupDialog } from "@/lib/chat/group-dialog"
import { canJoinGroup, groupName } from "@/lib/chat/grouping"
import {
  addToGroup,
  createGroup,
  editGroup,
  findGroup,
  removeFromGroup,
} from "@/lib/chat/groups"
import { flattenChats, orderChats } from "@/lib/chat/list"
import { showError } from "@/lib/errors"
import { GROUP_NAME_LENGTH } from "@/models/chat-group"
import { type ProjectColor, projectColors } from "@/models/project"

/** Makes a group of chats, or changes one: its name, color and chats. */
export function GroupDialog() {
  const request = useGroupDialog((state) => state.request)
  const visit = useGroupDialog((state) => state.visit)
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(request)
  if (request && request !== last) setLast(request)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeGroupDialog()
      }}
      open={request !== undefined}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <GroupForm key={visit} request={last} />
      </DialogContent>
    </Dialog>
  )
}

interface Props {
  request: { groupId?: string; chatIds: readonly string[] }
}

function GroupForm({ request: { groupId, chatIds } }: Props) {
  const id = useId()
  const group = findGroup(groupId)
  const lists = useChatList()
  const chats = orderChats(flattenChats(lists.active))
    .concat(lists.active.snoozed, lists.active.settled)
    .filter(canJoinGroup)
  const [name, setName] = useState(group?.name ?? "")
  const [color, setColor] = useState<ProjectColor | undefined>(group?.color)
  // Its snoozed and settled chats are in it too.
  const members = chats
    .filter((chat) => group && chat.groupId === group.id)
    .map((chat) => chat.id)
  const [checked, setChecked] = useState(
    () => new Set([...chatIds, ...members])
  )
  const [isSaving, setSaving] = useState(false)
  const isNamed = groupName(name) !== undefined

  function toggle(chatId: string, isOn: boolean): void {
    setChecked((was) => {
      const next = new Set(was)
      if (isOn) next.add(chatId)
      else next.delete(chatId)
      return next
    })
  }

  async function save(): Promise<void> {
    setSaving(true)
    try {
      if (group) {
        await editGroup(group.id, { name, color: color ?? null })
        const left = [...chatIds, ...members].filter(
          (chatId) => !checked.has(chatId)
        )
        removeFromGroup(left)
        addToGroup([...checked], group.id)
      } else {
        await createGroup({ name, color, chatIds: [...checked] })
      }
      closeGroupDialog()
    } catch (error) {
      showError(error, group ? "Couldn’t change the group" : "Couldn’t group")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (isNamed && !isSaving) void save()
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <DialogTitle>{group ? "Edit group" : "New group"}</DialogTitle>
        <DialogDescription>
          Groups keep chats together in the sidebar. Removing a group keeps its
          chats.
        </DialogDescription>
      </div>
      <div className="flex items-center gap-3">
        <Input
          aria-label="Group name"
          autoFocus
          className="min-w-0 flex-1"
          maxLength={GROUP_NAME_LENGTH}
          onChange={(event) => setName(event.target.value)}
          placeholder="Group name"
          value={name}
        />
      </div>
      <fieldset className="flex flex-wrap items-center gap-3">
        <legend className="sr-only">Color</legend>
        <button
          aria-label="No color"
          aria-pressed={color === undefined}
          className="relative size-5 rounded-full border border-dashed border-muted-foreground outline-none after:absolute after:-inset-2 hover:scale-110 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:shadow-[0_0_0_2px_var(--popover),0_0_0_3.5px_var(--foreground)] motion-safe:transition-[scale,box-shadow] motion-safe:duration-150"
          onClick={() => setColor(undefined)}
          title="No color"
          type="button"
        />
        {projectColors.map((option) => (
          <button
            aria-label={option}
            aria-pressed={option === color}
            className={cn(
              "relative size-5 rounded-full bg-current outline-none after:absolute after:-inset-2 hover:scale-110 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:shadow-[0_0_0_2px_var(--popover),0_0_0_3.5px_var(--foreground)] motion-safe:transition-[scale,box-shadow] motion-safe:duration-150",
              projectColorClass[option]
            )}
            key={option}
            onClick={() => setColor(option)}
            title={option}
            type="button"
          />
        ))}
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Chats</legend>
        {chats.length === 0 ? (
          <p className="text-sm text-muted-foreground">No chats to add.</p>
        ) : (
          <div className="max-h-60 scroll-fade overflow-y-auto">
            {chats.map((chat) => (
              <div className="flex items-center gap-3 py-1" key={chat.id}>
                <Checkbox
                  checked={checked.has(chat.id)}
                  id={`${id}-${chat.id}`}
                  onCheckedChange={(isOn) => toggle(chat.id, isOn === true)}
                />
                <label
                  className="min-w-0 flex-1 truncate text-sm"
                  htmlFor={`${id}-${chat.id}`}
                >
                  {chat.title}
                </label>
              </div>
            ))}
          </div>
        )}
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button onClick={closeGroupDialog} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!isNamed || isSaving} type="submit">
          {group ? "Save" : "Create group"}
        </Button>
      </div>
    </form>
  )
}
