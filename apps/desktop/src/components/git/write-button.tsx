import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"

interface Props {
  isWriting: boolean
  isDisabled: boolean
  /** There is a text already, which this replaces. */
  hasText: boolean
  onWrite: () => void
}

/** Has the chat's model write the text. */
export function WriteButton({
  isWriting,
  isDisabled,
  hasText,
  onWrite,
}: Props) {
  return (
    <Button
      className="text-muted-foreground"
      disabled={isWriting || isDisabled}
      onClick={onWrite}
      size="sm"
      type="button"
      variant="ghost"
    >
      {isWriting ? <Spinner /> : null}
      <span aria-live="polite">
        {isWriting ? "Writing…" : hasText ? "Rewrite it" : "Write it for me"}
      </span>
    </Button>
  )
}
