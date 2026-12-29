import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@repo/ui/components/attachment"
import {
  CodeBlock,
  CodeBlockContent,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@repo/ui/components/code-block"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { MessageSquare, X } from "lucide-react"

import { folderName } from "@/lib/chat/workspaces"
import type { LineComment } from "@/models/line-comment"

interface Props {
  comment: LineComment
  onRemove?: (id: string) => void
}

/** A line comment that goes with a message. It opens to show its lines. */
export function LineCommentTile({ comment, onRemove }: Props) {
  const { id, path, label, text, quote } = comment
  const name = `${folderName(path)} ${label}`

  return (
    <Attachment
      className="max-w-64 min-w-0 flex-nowrap gap-1.5 bg-background px-1.5 py-1 has-data-[slot=attachment-content]:px-1.5 has-data-[slot=attachment-content]:py-1"
      size="xs"
    >
      <Popover>
        <PopoverTrigger
          aria-label={`Show the comment on ${name}`}
          render={
            <AttachmentTrigger className="rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" />
          }
        />
        <PopoverContent align="start" className="w-96 gap-2 p-2">
          <PopoverTitle className="sr-only">Comment on {name}</PopoverTitle>
          {text && (
            <p className="max-h-40 scroll-fade overflow-y-auto px-1.5 pt-1 text-sm wrap-anywhere whitespace-pre-wrap">
              {text}
            </p>
          )}
          <CodeBlock size="sm">
            <CodeBlockHeader>
              <CodeBlockTitle className="font-normal" title={path}>
                {path}
              </CodeBlockTitle>
              <span className="ms-auto shrink-0 font-mono text-xs text-muted-foreground">
                {label}
              </span>
            </CodeBlockHeader>
            {quote && (
              <CodeBlockContent className="max-h-56 scroll-fade" wrap>
                {quote}
              </CodeBlockContent>
            )}
          </CodeBlock>
        </PopoverContent>
      </Popover>
      <AttachmentMedia>
        <MessageSquare className="text-link" />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{name}</AttachmentTitle>
        <AttachmentDescription>{text || "Quoted lines"}</AttachmentDescription>
      </AttachmentContent>
      {onRemove && (
        <AttachmentActions>
          <AttachmentAction
            aria-label={`Remove the comment on ${name}`}
            className="rounded-full opacity-0 group-focus-within/attachment:opacity-100 group-hover/attachment:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
            onClick={() => onRemove(id)}
          >
            <X />
          </AttachmentAction>
        </AttachmentActions>
      )}
    </Attachment>
  )
}
