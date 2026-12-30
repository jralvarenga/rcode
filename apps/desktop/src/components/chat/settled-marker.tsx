import { Button } from "@repo/ui/components/button"
import { Marker, MarkerContent, MarkerIcon } from "@repo/ui/components/marker"
import { CircleCheck } from "lucide-react"

import { PieceIn } from "@/components/chat/piece-in"
import { useNow } from "@/hooks/use-now"
import { formatFullTime } from "@/lib/chat/message-time"
import { formatSince } from "@/lib/utils"

interface Props {
  settledAt: Date
  onUnsettle: () => void
}

/** Ends the thread of a chat that was put away as done, and brings it back. */
export function SettledMarker({ settledAt, onUnsettle }: Props) {
  const now = useNow()
  return (
    <PieceIn>
      <Marker className="px-1">
        <MarkerIcon>
          <CircleCheck />
        </MarkerIcon>
        <MarkerContent className="flex items-center gap-1.5">
          <time
            dateTime={settledAt.toISOString()}
            title={formatFullTime(settledAt.getTime())}
          >
            Settled {formatSince(settledAt, new Date(now))}
          </time>
          <span aria-hidden="true">·</span>
          {/* Its padding is for the hover, so it starts right at the dot. */}
          <Button
            className="-ml-1.5 text-sm text-foreground"
            onClick={onUnsettle}
            size="xs"
            title="Put this chat back with the open ones"
            variant="ghost"
          >
            Un-settle
          </Button>
        </MarkerContent>
      </Marker>
    </PieceIn>
  )
}
