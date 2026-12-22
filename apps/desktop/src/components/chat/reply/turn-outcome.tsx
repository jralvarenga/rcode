import { Button } from "@repo/ui/components/button"
import { CircleAlert, RotateCw } from "lucide-react"

import { PieceIn } from "@/components/chat/piece-in"
import { TextIn } from "@/components/chat/text-in"
import { useSettings } from "@/hooks/use-settings"
import type { ChatTurn } from "@/models/chat"

/** Words of an error that the provider settings can fix. */
const setupPattern =
  /\binstall|\bsign(?:ed)?[ -]?in\b|\blog(?:ged)?[ -]?in\b|\bauth(?:enticat|oriz|\b)|\bunauth/i

interface Props {
  turn: ChatTurn
  /** Only the last message can be sent again. */
  onRetry: (() => void) | undefined
}

/** Says why a reply ended early, and what to do about it. */
export function TurnOutcome({ turn, onRetry }: Props) {
  const settings = useSettings()
  if (turn.status === "interrupted") {
    return (
      <p className="text-sm text-muted-foreground">
        <TextIn>Stopped</TextIn>
      </p>
    )
  }
  if (turn.status !== "failed") return null
  const isSetup = setupPattern.test(turn.error ?? "")

  return (
    <div className="flex items-start gap-2.5 text-sm" role="alert">
      <PieceIn className="mt-0.5 shrink-0">
        <CircleAlert aria-hidden="true" className="size-4 text-destructive" />
      </PieceIn>
      <div className="flex min-w-0 flex-col items-start gap-2">
        <p className="leading-5 wrap-anywhere whitespace-pre-wrap">
          <TextIn>
            {turn.error ?? "The agent stopped before it finished."}
          </TextIn>
        </p>
        <PieceIn className="flex gap-1.5">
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
        </PieceIn>
      </div>
    </div>
  )
}
