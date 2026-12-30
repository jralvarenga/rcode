import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { Layers, MessagesSquare, Search } from "lucide-react"
import { useId, useState } from "react"

import {
  ProjectGlyph,
  projectColorClass,
} from "@/components/projects/project-glyph"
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
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { GROUP_NAME_LENGTH } from "@/models/chat-group"
import { type ProjectColor, projectColors } from "@/models/project"

/** How many chats fit before the list gets a search. */
const SEARCH_FROM = 6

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
      <DialogContent
        className="gap-0 overflow-hidden rounded-2xl p-0 motion-reduce:animate-none sm:max-w-md"
        initialFocus="#group-name"
      >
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
  const projects = useProjectStore((state) => state.projects)
  // Those in it from the start go first, and stay there when they're left out.
  const [first] = useState(checked)
  const rows = [
    ...chats.filter((chat) => first.has(chat.id)),
    ...chats.filter((chat) => !first.has(chat.id)),
  ].map((chat) => ({ chat, project: findProject(projects, chat.folder) }))
  const [query, setQuery] = useState("")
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

  const words = query.trim().toLowerCase()
  const shown = rows.filter(({ chat, project }) =>
    `${chat.title} ${project?.name ?? ""}`.toLowerCase().includes(words)
  )

  return (
    <form
      className="flex max-h-[calc(100svh-4rem)] min-w-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        if (isNamed && !isSaving) void save()
      }}
    >
      <DialogTitle className="px-6 pt-5 pr-14 text-base">
        {group ? "Edit group" : "New group"}
      </DialogTitle>
      <DialogDescription className="sr-only">
        Its name, its color and the chats it keeps together in the sidebar.
      </DialogDescription>
      <div className="flex flex-col items-center px-6 pt-5 pb-7">
        <span
          className={cn(
            "relative flex size-18 items-center justify-center rounded-2xl transition-colors duration-200 motion-reduce:transition-none",
            color ? projectColorClass[color] : "text-muted-foreground"
          )}
        >
          <span className="absolute inset-0 rounded-2xl bg-current opacity-14" />
          <Layers aria-hidden="true" className="relative size-8" />
        </span>
        <Input
          aria-label="Group name"
          autoComplete="off"
          className="mt-3 h-10 border-0 bg-transparent text-center font-heading text-2xl font-medium shadow-none placeholder:text-muted-foreground/60 focus-visible:ring-0 md:text-2xl dark:bg-transparent"
          id="group-name"
          maxLength={GROUP_NAME_LENGTH}
          onChange={(event) => setName(event.target.value)}
          placeholder="Name your group"
          spellCheck={false}
          value={name}
        />
        <fieldset className="mt-3 flex items-center gap-3">
          <legend className="sr-only">Color</legend>
          <Swatch
            isChosen={color === undefined}
            label="No color"
            onChoose={() => setColor(undefined)}
          />
          {projectColors.map((option) => (
            <Swatch
              color={option}
              isChosen={option === color}
              key={option}
              label={option}
              onChoose={() => setColor(option)}
            />
          ))}
        </fieldset>
      </div>
      <fieldset className="flex min-h-0 min-w-0 flex-col border-t">
        <legend className="sr-only">Chats</legend>
        {rows.length > SEARCH_FROM && (
          <div className="flex h-11 shrink-0 items-center gap-2.5 border-b px-6">
            <Search
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <Input
              aria-label="Search chats"
              autoComplete="off"
              className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                // Enter looks for a chat here, and doesn't save the group.
                if (event.key === "Enter") event.preventDefault()
              }}
              placeholder="Search chats"
              spellCheck={false}
              value={query}
            />
          </div>
        )}
        <div className="max-h-62 min-h-0 scroll-fade overflow-y-auto px-3 py-2">
          {shown.map(({ chat, project }) => (
            <label
              className="flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150 hover:bg-muted/60 motion-reduce:transition-none"
              htmlFor={`${id}-${chat.id}`}
              key={chat.id}
            >
              {project ? (
                <ProjectGlyph icon={project.icon} />
              ) : (
                <MessagesSquare
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              )}
              <span className="min-w-0 truncate" title={chat.title}>
                {chat.title}
              </span>
              <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">
                {project?.name}
              </span>
              <Checkbox
                checked={checked.has(chat.id)}
                className="ml-auto"
                id={`${id}-${chat.id}`}
                onCheckedChange={(isOn) => toggle(chat.id, isOn === true)}
              />
            </label>
          ))}
          {shown.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              {rows.length ? "No chat with that name." : "No chats to add yet."}
            </p>
          )}
        </div>
      </fieldset>
      <footer className="flex shrink-0 items-center justify-between gap-4 border-t px-6 py-4">
        <span className="text-muted-foreground tabular-nums">
          {checked.size === 1 ? "1 chat" : `${checked.size || "No"} chats`}
        </span>
        <Button disabled={!isNamed || isSaving} type="submit">
          {isSaving && <Spinner />}
          {group ? "Save" : "Create group"}
        </Button>
      </footer>
    </form>
  )
}

interface SwatchProps {
  /** Missing for no color. */
  color?: ProjectColor
  label: string
  isChosen: boolean
  onChoose: () => void
}

function Swatch({ color, label, isChosen, onChoose }: SwatchProps) {
  return (
    <button
      aria-label={label}
      aria-pressed={isChosen}
      className={cn(
        "relative size-4 rounded-full outline-none after:absolute after:-inset-1.5 hover:scale-110 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:shadow-[0_0_0_2px_var(--popover),0_0_0_3.5px_var(--foreground)] motion-safe:transition-[scale,box-shadow] motion-safe:duration-150",
        color
          ? cn("bg-current", projectColorClass[color])
          : "border border-dashed border-muted-foreground"
      )}
      onClick={onChoose}
      title={label}
      type="button"
    />
  )
}
