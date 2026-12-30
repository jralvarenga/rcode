import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Toggle } from "@repo/ui/components/toggle"
import { useMutation } from "@tanstack/react-query"
import { SmilePlus } from "lucide-react"
import { useState } from "react"

import { reactToIssue } from "@/lib/issues/queries"
import { reactionEmojis } from "@/lib/issues/reactions"
import type { IssueDetail, IssueReaction, ReactionEmoji } from "@/models/issue"

interface Props {
  issue: IssueDetail
  /** The comment they're on, or the issue itself. */
  comment?: string
  reactions: IssueReaction[]
}

/** How people reacted. A click adds this account's, or takes it back. */
export function IssueReactions({ issue, comment, reactions }: Props) {
  const [isOpen, setOpen] = useState(false)
  const canReact = issue.permissions.react
  const react = useMutation({
    mutationFn: (change: { emoji: ReactionEmoji; add: boolean }) =>
      reactToIssue(issue.url, { ...change, comment: comment ?? null }),
    meta: { errorTitle: "Couldn’t change your reaction" },
  })
  if (!canReact && !reactions.length) return null
  const isMine = (emoji: ReactionEmoji) =>
    reactions.some((one) => one.emoji === emoji && one.isMine)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {reactionEmojis.map(({ id, character, name }) => {
        const found = reactions.find((one) => one.emoji === id)
        if (!found) return null
        return (
          <Toggle
            aria-label={`${name}: ${found.count}`}
            className="h-6 min-w-0 rounded-full border border-border px-2 text-xs font-normal tabular-nums disabled:opacity-100 aria-pressed:border-ring"
            disabled={!canReact || react.isPending}
            key={id}
            onPressedChange={(add) => react.mutate({ emoji: id, add })}
            pressed={found.isMine}
            title={name}
          >
            <span aria-hidden="true">{character}</span>
            {found.count}
          </Toggle>
        )
      })}
      {canReact ? (
        <Popover onOpenChange={setOpen} open={isOpen}>
          <PopoverTrigger
            render={
              <Button
                aria-label="Add a reaction"
                className="rounded-full text-muted-foreground"
                disabled={react.isPending}
                size="icon-xs"
                title="Add a reaction"
                variant="ghost"
              />
            }
          >
            <SmilePlus aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent align="start" className="w-auto p-1">
            <div className="flex gap-0.5">
              {reactionEmojis.map(({ id, character, name }) => (
                <Toggle
                  aria-label={name}
                  className="size-8 min-w-0 p-0 text-base"
                  key={id}
                  onPressedChange={(add) => {
                    setOpen(false)
                    react.mutate({ emoji: id, add })
                  }}
                  pressed={isMine(id)}
                  title={name}
                >
                  <span aria-hidden="true">{character}</span>
                </Toggle>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
