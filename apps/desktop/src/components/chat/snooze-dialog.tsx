import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { useState } from "react"

import { snoozeChats } from "@/lib/chat/organize"
import {
  formatSnooze,
  readFieldTime,
  snoozeChoices,
  toFieldTime,
} from "@/lib/chat/snooze"
import { closeSnoozeDialog, useSnoozeDialog } from "@/lib/chat/snooze-dialog"
import { useChatStore } from "@/lib/chat/store"

/** Snoozes a chat until a date and time the person picks, over any page. */
export function SnoozeDialog() {
  const { chatId, visit } = useSnoozeDialog()
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(chatId)
  if (chatId && chatId !== last) setLast(chatId)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeSnoozeDialog()
      }}
      open={chatId !== undefined}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-sm">
        <SnoozeForm chatId={last} key={visit} />
      </DialogContent>
    </Dialog>
  )
}

interface FormProps {
  chatId: string
}

function SnoozeForm({ chatId }: FormProps) {
  const current = useChatStore(
    ({ chats, saved }) => (chats[chatId] ?? saved[chatId])?.snoozedUntil
  )
  const [opened] = useState(() => new Date())
  const [value, setValue] = useState(() =>
    toFieldTime(
      current ??
        snoozeChoices(opened).find(({ id }) => id === "tomorrow")?.until ??
        opened
    )
  )
  const until = readFieldTime(value, new Date())

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!until) return
        snoozeChats([chatId], until)
        closeSnoozeDialog()
      }}
    >
      <div className="flex flex-col gap-1.5">
        <DialogTitle>Snooze until…</DialogTitle>
        <DialogDescription>
          It comes back then, or sooner if its agent needs you.
        </DialogDescription>
      </div>
      <Input
        aria-label="Date and time"
        autoFocus
        min={toFieldTime(opened)}
        onChange={(event) => setValue(event.target.value)}
        type="datetime-local"
        value={value}
      />
      <p className="min-h-5 text-sm text-muted-foreground">
        {until
          ? `Comes back ${formatSnooze(until, opened)}`
          : "Pick a time that’s still to come."}
      </p>
      <div className="flex justify-end gap-2">
        <Button onClick={closeSnoozeDialog} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!until} type="submit">
          Snooze
        </Button>
      </div>
    </form>
  )
}
