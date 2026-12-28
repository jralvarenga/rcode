import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { useId, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { useComputers, useMoveChat } from "@/hooks/computers/use-computers"
import { useSettings } from "@/hooks/use-settings"
import {
  closeMoveDialog,
  type MoveDialogState,
  useMoveDialog,
} from "@/lib/computers/move-dialog"

/** Has a chat go on on another computer (FR-RM-3), over whatever page asked. */
export function MoveChatDialog() {
  const chat = useMoveDialog((state) => state.chat)
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(chat)
  if (chat && chat !== last) setLast(chat)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeMoveDialog()
      }}
      open={chat !== undefined}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <MoveForm chat={last} key={last.id} />
      </DialogContent>
    </Dialog>
  )
}

interface Props {
  chat: NonNullable<MoveDialogState["chat"]>
}

function MoveForm({ chat }: Props) {
  const id = useId()
  const { data: computers, isError, refetch } = useComputers()
  const [chosen, setChosen] = useState<string>()
  const move = useMoveChat()
  const settings = useSettings()
  const computer =
    computers?.find((computer) => computer.id === chosen) ?? computers?.[0]
  const hasNone = computers?.length === 0

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (hasNone) {
          closeMoveDialog()
          settings.open("remote")
        } else if (computer) {
          move.mutate(
            { chatId: chat.id, computer },
            // Another chat can be the one it asks about by then.
            {
              onSuccess: () => {
                if (useMoveDialog.getState().chat?.id === chat.id) {
                  closeMoveDialog()
                }
              },
            }
          )
        }
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <DialogTitle>Continue on another computer</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          “{chat.title}” goes there with its messages, files and work,
          uncommitted changes included.
          {chat.activity && " Its agent stops here and goes on there."}
        </DialogDescription>
      </div>
      {isError ? (
        <LoadFailed refetch={refetch} title="Couldn’t read your computers">
          Your computers aren’t available right now.
        </LoadFailed>
      ) : !computers ? (
        <Skeleton className="h-10 rounded-lg" />
      ) : hasNone ? (
        <p className="text-sm text-muted-foreground">
          No other computer is paired yet.
        </p>
      ) : (
        <RadioGroup
          aria-label="Computer"
          disabled={move.isPending}
          onValueChange={(value) => setChosen(String(value))}
          value={computer?.id}
        >
          {computers.map(({ id: value, name }) => (
            <div className="flex items-center gap-3 py-1" key={value}>
              <RadioGroupItem id={`${id}-${value}`} value={value} />
              <label
                className="min-w-0 flex-1 truncate text-sm"
                htmlFor={`${id}-${value}`}
              >
                {name}
              </label>
            </div>
          ))}
        </RadioGroup>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={closeMoveDialog} type="button" variant="ghost">
          {move.isPending ? "Close" : "Cancel"}
        </Button>
        <Button
          disabled={move.isPending || (!computer && !hasNone)}
          type="submit"
        >
          {move.isPending && <Spinner />}
          {hasNone
            ? "Add computer"
            : move.isPending
              ? "Moving…"
              : "Continue there"}
        </Button>
      </div>
    </form>
  )
}
