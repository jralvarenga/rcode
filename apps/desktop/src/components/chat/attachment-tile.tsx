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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { FileIcon, X } from "lucide-react"
import { useState } from "react"

import { AttachmentPreview } from "@/components/chat/attachment-preview"
import { useAttachmentSource } from "@/hooks/chat/use-attachment-source"
import { describeFile } from "@/lib/chat/attachments"
import { useCaptureFeedback } from "@/lib/window-capture/capture"
import type { ChatAttachment } from "@/models/chat"

interface Props {
  attachment: ChatAttachment
  onRemove?: (id: string) => void
}

/** Shows an attachment with an accessible preview and optional draft removal. */
export function AttachmentTile({ attachment, onRemove }: Props) {
  const [open, setOpen] = useState(false)
  const { kind, capture } = attachment
  const caption =
    capture && [capture.app, capture.title].filter(Boolean).join(" · ")
  const name = caption || attachment.name
  const feedback = useCaptureFeedback(({ recent }) =>
    onRemove && recent?.id === attachment.id ? recent : undefined
  )
  const [imageError, setImageError] = useState(false)
  const { url, isMissing } = useAttachmentSource(attachment, kind === "image")
  // It keeps its place while the image is read.
  const thumbnail = kind === "image" && !imageError && !isMissing

  return (
    <Attachment
      className={cn(
        "max-w-64 flex-nowrap bg-background",
        feedback?.animate &&
          "motion-safe:animate-in motion-safe:duration-300 motion-safe:zoom-in-95 motion-safe:fade-in",
        thumbnail
          ? cn(
              "h-16 w-24 min-w-0 overflow-hidden rounded-lg",
              caption && "h-20 w-36 flex-col"
            )
          : "min-w-0 gap-1.5 px-1.5 py-1 has-data-[slot=attachment-content]:px-1.5 has-data-[slot=attachment-content]:py-1"
      )}
      size="xs"
    >
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          aria-label={`Preview ${name}`}
          render={
            <AttachmentTrigger className="rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" />
          }
        />
        <DialogContent className="z-50 flex max-h-[90svh] min-w-0 flex-col gap-4 overflow-hidden motion-reduce:animate-none! sm:max-w-2xl">
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle className="wrap-anywhere">{name}</DialogTitle>
            <DialogDescription>{describeFile(attachment)}</DialogDescription>
          </DialogHeader>
          {open && (
            <div className="min-h-0 scroll-fade overflow-auto">
              <AttachmentPreview attachment={attachment} />
              {capture?.text && (
                <details className="mt-3 rounded-lg bg-muted p-3">
                  <summary className="cursor-pointer text-sm">App text</summary>
                  <pre className="mt-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                    {capture.text}
                  </pre>
                </details>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
      {thumbnail ? (
        <>
          <div className="relative min-h-0 w-full flex-1">
            {url ? (
              <img
                alt=""
                className="size-full object-cover"
                draggable={false}
                onError={() => setImageError(true)}
                src={url}
              />
            ) : (
              <Skeleton className="size-full rounded-none" />
            )}
            {feedback?.flash && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 hidden bg-foreground/35 motion-safe:block motion-safe:animate-out motion-safe:duration-300 motion-safe:fill-mode-forwards motion-safe:fade-out"
              />
            )}
          </div>
          {caption && (
            <span
              className="w-full truncate px-1.5 py-0.5 text-xs"
              title={caption}
            >
              {caption}
            </span>
          )}
        </>
      ) : (
        <>
          <AttachmentMedia>
            <FileIcon />
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle>{name}</AttachmentTitle>
            <AttachmentDescription>
              {describeFile(attachment)}
            </AttachmentDescription>
          </AttachmentContent>
        </>
      )}
      {onRemove && (
        <AttachmentActions
          className={cn(thumbnail && "absolute top-0.5 right-0.5")}
        >
          <AttachmentAction
            aria-label={`Remove ${name}`}
            className={cn(
              "rounded-full opacity-0 group-focus-within/attachment:opacity-100 group-hover/attachment:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
              thumbnail && "bg-card/90"
            )}
            onClick={() => onRemove(attachment.id)}
          >
            <X />
          </AttachmentAction>
        </AttachmentActions>
      )}
    </Attachment>
  )
}
