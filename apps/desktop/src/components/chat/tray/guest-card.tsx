import { Button } from "@repo/ui/components/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@repo/ui/components/item"
import { Spinner } from "@repo/ui/components/spinner"
import { Paperclip, UserRound } from "lucide-react"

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
    <Item
      aria-label={`${name} wants to send a message`}
      className="gap-3 rounded-2xl bg-card shadow-sm"
      role="alertdialog"
      variant="outline"
    >
      <ItemMedia className="self-start" variant="icon">
        <UserRound />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="min-w-0">
          <span className="truncate">{name}</span>
          <span className="shrink-0 font-normal text-muted-foreground">
            (guest) wants to send
          </span>
        </ItemTitle>
        <ItemDescription className="line-clamp-none max-h-40 scroll-fade overflow-y-auto wrap-anywhere whitespace-pre-wrap text-foreground">
          {message.text}
        </ItemDescription>
        {message.files.length > 0 && (
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {message.files.map((file) => (
              <li
                className="flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs text-muted-foreground"
                key={file.id}
              >
                <Paperclip aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate">{file.name}</span>
                <span className="shrink-0">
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
      </ItemContent>
      <ItemActions className="w-full justify-end gap-1.5">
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
      </ItemActions>
    </Item>
  )
}
