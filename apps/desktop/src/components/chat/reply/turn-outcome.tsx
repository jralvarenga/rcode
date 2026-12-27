import { Button } from "@repo/ui/components/button"
import { RotateCw } from "lucide-react"

import { PieceIn } from "@/components/chat/piece-in"
import { ErrorDetails } from "@/components/error-details"
import { useSettings } from "@/hooks/use-settings"
import type { ChatTurn } from "@/models/chat"

/** Words of an error that the provider settings can fix. */
const setupPattern =
  /\binstall|\bsign(?:ed)?[ -]?in\b|\blog(?:ged)?[ -]?in\b|\bauth(?:enticat|oriz|\b)|\bunauth/i

interface Props {
  turn: ChatTurn
  /** Only the last message can be sent again. */
  onRetry: (() => void) | undefined
  /** Whether a plan limit ended it, and the chat still waits for it. */
  isLimited: boolean
}

/** Says that a reply ended early, and what to do about it. */
export function TurnOutcome({ turn, onRetry, isLimited }: Props) {
  const settings = useSettings()
  if (turn.status === "interrupted") {
    return (
      <PieceIn>
        <p className="text-sm text-muted-foreground">Stopped</p>
      </PieceIn>
    )
  }
  if (turn.status !== "failed") return null
  const isSetup = !isLimited && setupPattern.test(turn.error ?? "")

  return (
    <PieceIn className="flex flex-col items-start gap-2 text-sm">
      <p className="flex items-center gap-1.5 text-muted-foreground">
        {isLimited ? "Paused at the usage limit" : "Didn’t finish"}
        <ErrorDetails
          message={turn.error ?? "The agent stopped before it finished."}
          title="The reply didn’t finish"
        />
      </p>
      <div className="flex gap-1.5">
        {onRetry && turn.prompt && (
          <Button onClick={onRetry} size="sm" variant="outline">
            <RotateCw />
            Try again
          </Button>
        )}
        {isSetup && (
          <Button
            onClick={() => settings.open("providers")}
            size="sm"
            variant="ghost"
          >
            Open providers
          </Button>
        )}
      </div>
    </PieceIn>
  )
}
