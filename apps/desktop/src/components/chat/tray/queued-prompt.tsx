import { Button } from "@repo/ui/components/button"
import { Textarea } from "@repo/ui/components/textarea"
import { ArrowUp, CornerDownRight, Pencil, X } from "lucide-react"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { countLineComments } from "@/lib/line-comments/format"
import type { Prompt } from "@/models/chat"

interface Props {
  prompt: Prompt
  /** Whether it goes to another model than the one that is answering. */
  switchesModel: boolean
  /** Whether the agent works. It sends itself after that. */
  isRunning: boolean
  /** Sends it now. While the agent works, that stops it first. */
  onSend: () => void
  onRemove: () => void
  /** Called when editing starts, so it waits until the edit ends. */
  onEdit: () => void
  /** Ends the edit, with the new text unless it was canceled. */
  onFinish: (text?: string) => void
}

/**
 * A follow-up that waits for the agent to finish, or steers it right away. It
 * can be edited where it waits, and isn't sent meanwhile.
 */
export function QueuedPrompt({
  prompt,
  switchesModel,
  isRunning,
  onSend,
  onRemove,
  onEdit,
  onFinish,
}: Props) {
  const [draft, setDraft] = useState<string>()
  const files = prompt.attachments.length
  const comments = prompt.lineComments?.length ?? 0
  const extras = [
    files && `${files} ${files === 1 ? "file" : "files"}`,
    comments && countLineComments(comments),
  ].filter(Boolean)
  // Written by rcode or another agent, for this one to read as it is.
  const { watch, sentBy } = prompt
  const canSave = Boolean(draft?.trim() || extras.length)

  // Leaving the chat mid-edit lets it go on as it was. Save and Cancel end
  // the edit themselves, so this only runs when the row goes away.
  const isEditing = draft !== undefined
  const editingRef = useRef(isEditing)
  editingRef.current = isEditing
  const finishRef = useRef(onFinish)
  finishRef.current = onFinish
  useEffect(
    () => () => {
      if (editingRef.current) finishRef.current()
    },
    []
  )

  function edit(): void {
    onEdit()
    setDraft(prompt.text)
  }

  function save(): void {
    if (!canSave || draft === undefined) return
    editingRef.current = false
    setDraft(undefined)
    onFinish(draft.trim())
  }

  function cancel(): void {
    editingRef.current = false
    setDraft(undefined)
    onFinish()
  }

  /** Saves with Enter and cancels with Escape, like the composer. */
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      cancel()
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      save()
    }
  }

  if (draft !== undefined) {
    return (
      <div className="flex flex-col gap-1 rounded-xl bg-muted/60 p-1 text-sm ring-1 ring-ring/40">
        <Textarea
          aria-label="Edit follow-up"
          autoFocus
          className="max-h-40 min-h-0 scroll-fade resize-none border-0 bg-transparent px-2.5 py-1.5 shadow-none focus-visible:ring-0 md:text-sm dark:bg-transparent"
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => {
            const end = event.currentTarget.value.length
            event.currentTarget.setSelectionRange(end, end)
          }}
          onKeyDown={handleKeyDown}
          value={draft}
        />
        <div className="flex items-center justify-end gap-1">
          <span className="mr-auto pl-2.5 text-xs text-muted-foreground">
            Waits while you edit
          </span>
          <Button onClick={cancel} size="xs" variant="ghost">
            Cancel
          </Button>
          <Button disabled={!canSave} onClick={save} size="xs">
            Save
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-9 items-center gap-2 rounded-xl bg-muted/60 pr-1 pl-3 text-sm">
      <CornerDownRight
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      {watch ? (
        <span className="min-w-0 flex-1 truncate">
          {watch.title}
          <span className="text-muted-foreground"> · {watch.subject}</span>
        </span>
      ) : (
        <button
          className="min-w-0 flex-1 cursor-text truncate text-left outline-none focus-visible:underline"
          onClick={edit}
          title="Edit"
          type="button"
        >
          {sentBy && (
            <span className="text-muted-foreground">{sentBy.title}: </span>
          )}
          {prompt.text || extras.join(", ")}
          {prompt.text && comments > 0 && (
            <span className="text-muted-foreground">
              {" "}
              · {countLineComments(comments)}
            </span>
          )}
        </button>
      )}
      {switchesModel ? (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AgentIcon agent={prompt.model.agent} />
          {prompt.model.name}
        </span>
      ) : null}
      {!watch && (
        <Button
          aria-label="Edit follow-up"
          onClick={edit}
          size="icon-xs"
          variant="ghost"
        >
          <Pencil />
        </Button>
      )}
      {isRunning ? (
        <Button
          onClick={onSend}
          size="xs"
          title="Stop the agent and send this now"
          variant="ghost"
        >
          Steer
        </Button>
      ) : (
        <Button
          aria-label="Send now"
          onClick={onSend}
          size="icon-xs"
          variant="ghost"
        >
          <ArrowUp />
        </Button>
      )}
      <Button
        aria-label="Remove follow-up"
        onClick={onRemove}
        size="icon-xs"
        variant="ghost"
      >
        <X />
      </Button>
    </div>
  )
}
