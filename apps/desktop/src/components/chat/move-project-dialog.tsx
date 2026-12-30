import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command"
import { Kbd } from "@repo/ui/components/kbd"
import { Spinner } from "@repo/ui/components/spinner"
import { toast } from "@repo/ui/components/toast"
import { MessagesSquare } from "lucide-react"
import { type ReactNode, useState } from "react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { closeMoveProjectDialog, useMoveDialog } from "@/lib/chat/move-dialog"
import { moveToProject } from "@/lib/chat/project-move"
import { useChatStore } from "@/lib/chat/store"
import { relativePath } from "@/lib/chat/workspaces"
import { showError } from "@/lib/errors"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"

/** What "No project" is in the list, since a project's value is its id. */
const NONE = "none"

/** Moves a chat to another project or to none (FR-PR-1), over any page. */
export function MoveProjectDialog() {
  const chatId = useMoveDialog((state) => state.chatId)
  const visit = useMoveDialog((state) => state.visit)
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(chatId)
  if (chatId && chatId !== last) setLast(chatId)
  if (!last) return null
  return (
    <CommandDialog
      className="top-[22vh] motion-reduce:animate-none sm:max-w-lg"
      description="Choose the project this chat goes on in."
      onOpenChange={(open) => {
        if (!open) closeMoveProjectDialog()
      }}
      open={chatId !== undefined}
      title="Move to project"
    >
      <ProjectPicker chatId={last} key={`${last}-${visit}`} />
    </CommandDialog>
  )
}

interface Place {
  id: string
  name: string
  icon: ReactNode
  /** Where its chats work, missing for no project. */
  folder?: string
  isCurrent: boolean
}

/** Every place the chat can go. Choosing one moves it at once. */
function ProjectPicker({ chatId }: { chatId: string }) {
  const chat = useChatStore(
    (state) => state.chats[chatId] ?? state.saved[chatId]
  )
  const projects = useProjectStore((state) => state.projects)
  const [query, setQuery] = useState("")
  /** The row the person moved to, until the search changes. */
  const [pointed, setPointed] = useState<string>()
  const [movingTo, setMovingTo] = useState<string>()

  const current = findProject(projects, chat?.folder)
  const places: Place[] = projects.map((project) => ({
    id: project.id,
    name: project.name,
    icon: <ProjectGlyph icon={project.icon} />,
    folder: project.folders[0],
    isCurrent: project === current,
  }))
  places.push({
    id: NONE,
    name: "No project",
    icon: <MessagesSquare aria-hidden="true" />,
    // A chat in a folder that was never added is in neither.
    isCurrent: chat !== undefined && chat.folder === undefined,
  })
  const words = query.trim().toLowerCase()
  const shown = places.filter(({ name, folder }) =>
    `${name} ${folder ?? ""}`.toLowerCase().includes(words)
  )
  const choices = shown.filter(({ isCurrent }) => !isCurrent)
  const highlighted = choices.find(({ id }) => id === pointed) ?? choices[0]

  async function move(place: Place): Promise<void> {
    if (movingTo !== undefined || place.isCurrent) return
    setMovingTo(place.id)
    try {
      await moveToProject(chatId, place.folder)
      toast.success("Chat moved", {
        description:
          place.id === NONE ? "It’s in Chats." : `It’s in ${place.name} now.`,
      })
      if (useMoveDialog.getState().chatId === chatId) closeMoveProjectDialog()
    } catch (error) {
      showError(error, "Couldn’t move the chat")
    } finally {
      setMovingTo(undefined)
    }
  }

  return (
    <Command
      filter={false}
      onQueryChange={(next) => {
        setQuery(next)
        setPointed(undefined)
      }}
      onValueChange={(value, { reason }) => {
        if (reason === "list-navigation" || reason === "item-hover") {
          setPointed(value ?? undefined)
        }
      }}
      query={query}
      value={highlighted?.id ?? null}
    >
      <CommandInput
        placeholder={chat ? `Move “${chat.title}” to…` : "Move to…"}
      />
      {/* On a wrapper, or the list's fade would take the line too. */}
      <div className="border-t">
        <CommandList className="max-h-80 px-1 py-0.5">
          <CommandGroup>
            {shown.map((place) => (
              <CommandItem
                className="h-10 gap-3 px-2.5"
                disabled={place.isCurrent}
                key={place.id}
                onSelect={() => void move(place)}
                value={place.id}
              >
                <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                  {place.icon}
                </span>
                <span className="max-w-1/2 shrink-0 truncate">
                  {place.name}
                </span>
                <span
                  className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
                  title={place.folder}
                >
                  {place.folder ? relativePath(place.folder, undefined) : null}
                </span>
                {place.isCurrent ? (
                  <span className="shrink-0 text-xs">It’s here</span>
                ) : movingTo === place.id ? (
                  <Spinner aria-label="Moving" />
                ) : (
                  <Kbd
                    aria-hidden="true"
                    className="invisible bg-foreground/10 group-data-highlighted/command-item:visible"
                  >
                    ↵
                  </Kbd>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandEmpty className="text-muted-foreground">
            No project with that name.
          </CommandEmpty>
        </CommandList>
      </div>
      <p className="border-t px-4 py-3 text-xs text-muted-foreground">
        The chat goes on in the main checkout. Files it changed stay where they
        are.
      </p>
    </Command>
  )
}
