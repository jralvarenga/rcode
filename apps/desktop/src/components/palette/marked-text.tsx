import type { TextSegment } from "@/models/message-search"

interface Props {
  segments: readonly TextSegment[]
}

/** A text with what was searched standing out from the rest. */
export function MarkedText({ segments }: Props) {
  let at = 0
  return segments.map(({ text, isMatch }) => {
    const key = at
    at += text.length
    return isMatch ? (
      <mark
        className="rounded-xs bg-primary/15 text-foreground dark:bg-primary/25"
        key={key}
      >
        {text}
      </mark>
    ) : (
      <span key={key}>{text}</span>
    )
  })
}
