import { Avatar, AvatarFallback } from "@repo/ui/components/avatar"
import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"

import { useAnswerGuest } from "@/hooks/guests/use-guest-shares"
import { describeFile } from "@/lib/chat/attachments"
import type { WaitingMessage } from "@/models/guest"

interface Props {
  shareId: string
  guestName: string | null
  message: WaitingMessage
}

/**
 * A guest's message, which waits for the person (FR-RM-5). Nothing of it
 * reaches the agent until Send.
 */
export function GuestCard({ shareId, guestName, message }: Props) {
  const answer = useAnswerGuest()
  const name = guestName ?? "Your guest"
  const isSending = answer.isPending && answer.variables?.isSent
  const isDismissing = answer.isPending && !answer.variables?.isSent

  return (
    <section
      aria-label={`${name} wants to send a message`}
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4 text-sm shadow-sm"
      role="alertdialog"
    >
      <div className="flex min-w-0 gap-3">
        <Avatar>
          <AvatarFallback className="font-medium text-foreground">
            {name.slice(0, 1).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="flex min-w-0 items-baseline gap-2">
            <span className="truncate font-medium">{name}</span>
            <span className="shrink-0 text-muted-foreground">Guest</span>
          </p>
          <p className="max-h-40 scroll-fade overflow-y-auto leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {message.text}
          </p>
          {message.files.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {message.files.map((file) => (
                <li
                  className="flex max-w-full items-baseline gap-2 rounded-lg bg-muted px-3 py-1.5"
                  key={file.id}
                >
                  <span className="truncate">{file.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {describeFile({
                      name: file.name,
                      size: file.size,
                      type: file.mime,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-11">
        <p className="mr-auto text-muted-foreground">
          The agent hasn’t seen this
        </p>
        <Button
          disabled={answer.isPending}
          onClick={() =>
            answer.mutate({ shareId, messageId: message.id, isSent: false })
          }
          size="sm"
          variant="ghost"
        >
          {isDismissing && <Spinner />}
          Dismiss
        </Button>
        <Button
          disabled={answer.isPending}
          onClick={() =>
            answer.mutate({ shareId, messageId: message.id, isSent: true })
          }
          size="sm"
        >
          {isSending && <Spinner />}
          Send to agent
        </Button>
      </div>
    </section>
  )
}
