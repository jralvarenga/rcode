import { Button } from "@repo/ui/components/button"
import { Monitor } from "lucide-react"

import { useOpenComputer } from "@/hooks/computers/use-computers"
import { stayHere } from "@/lib/computers/move"
import { useHost } from "@/lib/host/host"
import type { MovedTo } from "@/models/computer"

interface Props {
  chatId: string
  computer: MovedTo
}

/** Takes the composer's place in a chat that goes on on another computer. */
export function MovedNotice({ chatId, computer }: Props) {
  const open = useOpenComputer()
  // Another computer's list of computers isn't this one's.
  const canOpen = useHost((state) => !state.computer)
  return (
    <section
      aria-label="Moved chat"
      className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-muted/60 py-2 pr-2 pl-3 text-sm"
    >
      <Monitor
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <p className="min-w-0 flex-1 basis-40 wrap-anywhere" role="status">
        This chat goes on on {computer.name}.
      </p>
      <div className="flex gap-1.5">
        <Button
          onClick={() => stayHere(chatId)}
          size="sm"
          title="Writes in this copy, which doesn’t follow the other one"
          variant="ghost"
        >
          Use this copy
        </Button>
        {canOpen && (
          <Button
            disabled={open.isPending}
            onClick={() => open.mutate([computer, `/chats/${computer.chatId}`])}
            size="sm"
          >
            Open there
          </Button>
        )}
      </div>
    </section>
  )
}
