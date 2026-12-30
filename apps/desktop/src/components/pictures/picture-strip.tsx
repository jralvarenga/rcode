import { AttachmentGroup } from "@repo/ui/components/attachment"
import { cn } from "@repo/ui/lib/utils"

import { AttachmentTile } from "@/components/chat/attachment-tile"
import type { ChatAttachment } from "@/models/chat"

interface Props {
  pictures: readonly ChatAttachment[]
  /** Left out once they can't be taken out anymore. */
  onRemove?: (id: string) => void
  className?: string
}

/** The pictures that go out with a text, under it. */
export function PictureStrip({ pictures, onRemove, className }: Props) {
  if (!pictures.length) return null
  return (
    <AttachmentGroup
      aria-label="Pictures"
      className={cn("gap-2", className)}
      role="group"
    >
      {pictures.map((picture) => (
        <AttachmentTile
          attachment={picture}
          key={picture.id}
          onRemove={onRemove}
        />
      ))}
    </AttachmentGroup>
  )
}
