import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { Spinner } from "@repo/ui/components/spinner"
import { toast } from "@repo/ui/components/toast"
import { MessagesSquare } from "lucide-react"
import { type ReactNode, useId, useState } from "react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { closeMoveProjectDialog, useMoveDialog } from "@/lib/chat/move-dialog"
import { moveToProject } from "@/lib/chat/project-move"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"

/** What "No project" is in the list, since a project's value is its folder. */
const NONE = ""

/** Moves a chat to another project or to none (FR-PR-1), over any page. */
export function MoveProjectDialog() {
  const chatId = useMoveDialog((state) => state.chatId)
  const visit = useMoveDialog((state) => state.visit)
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(chatId)
  if (chatId && chatId !== last) setLast(chatId)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeMoveProjectDialog()
      }}
      open={chatId !== undefined}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <MoveForm chatId={last} key={`${last}-${visit}`} />
      </DialogContent>
    </Dialog>
  )
}

interface Props {
  chatId: string
}

function MoveForm({ chatId }: Props) {
  const id = useId()
  const chat = useChatStore(
    (state) => state.chats[chatId] ?? state.saved[chatId]
  )
  const projects = useProjectStore((state) => state.projects)
  const current = findProject(projects, chat?.folder)
  const [chosen, setChosen] = useState(current?.folders[0] ?? NONE)
  const [isMoving, setMoving] = useState(false)
  const isSame = chosen === (current?.folders[0] ?? NONE)

  async function move(): Promise<void> {
    const target = projects.find(({ folders }) => folders[0] === chosen)
    setMoving(true)
    try {
      await moveToProject(chatId, chosen || undefined)
      toast.success("Chat moved", {
        description: target ? `It’s in ${target.name} now.` : "It’s in Chats.",
      })
      if (useMoveDialog.getState().chatId === chatId) closeMoveProjectDialog()
    } catch (error) {
      showError(error, "Couldn’t move the chat")
    } finally {
      setMoving(false)
    }
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!isSame && !isMoving) void move()
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <DialogTitle>Move to project</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {chat ? `“${chat.title}”` : "The chat"} goes on in the project’s main
          checkout. Files stay where they are, and its agent is told the rest.
        </DialogDescription>
      </div>
      <div className="max-h-72 scroll-fade overflow-y-auto">
        <RadioGroup
          aria-label="Project"
          disabled={isMoving}
          onValueChange={(value) => setChosen(String(value))}
          value={chosen}
        >
          {projects.map((project) => (
            <Choice
              id={`${id}-${project.id}`}
              isCurrent={project === current}
              key={project.id}
              label={project.name}
              value={project.folders[0] ?? NONE}
            >
              <ProjectGlyph className="size-4" icon={project.icon} />
            </Choice>
          ))}
          <Choice
            id={`${id}-none`}
            isCurrent={!current}
            label="No project"
            value={NONE}
          >
            <MessagesSquare className="size-4 text-muted-foreground" />
          </Choice>
        </RadioGroup>
      </div>
      <div className="flex justify-end gap-2">
        <Button onClick={closeMoveProjectDialog} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={isSame || isMoving} type="submit">
          {isMoving && <Spinner />}
          {isMoving ? "Moving…" : "Move"}
        </Button>
      </div>
    </form>
  )
}

interface ChoiceProps {
  id: string
  value: string
  label: string
  isCurrent: boolean
  children: ReactNode
}

function Choice({ id, value, label, isCurrent, children }: ChoiceProps) {
  return (
    <div className="flex items-center gap-3 py-1">
      <RadioGroupItem id={id} value={value} />
      <label
        className="flex min-w-0 flex-1 items-center gap-2 text-sm"
        htmlFor={id}
      >
        {children}
        <span className="truncate">{label}</span>
        {isCurrent && (
          <span className="shrink-0 text-xs text-muted-foreground">
            Current
          </span>
        )}
      </label>
    </div>
  )
}
