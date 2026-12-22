import { cn } from "@repo/ui/lib/utils"
import { Fragment, useState } from "react"

import { useIsNew } from "@/contexts/chat/arrival-context"
import { prefersReducedMotion } from "@/lib/chat/motion"

/** From the first letter to the last, however long the text is. */
const STAGGER_MS = 300
/** Longer text comes in by word, since single letters would be a blur. */
const MAX_LETTERS = 80

interface Props {
  children: string
}

/**
 * Text that rises out of a blur letter by letter, again whenever it changes.
 * It's Magic UI's Text Animate ("blur in up") in CSS, and turns into plain
 * text at the end, so it can be selected, cut off and made to shimmer.
 */
export function TextIn({ children: text }: Props) {
  const isNew = useIsNew()
  const [settled, setSettled] = useState(isNew ? undefined : text)
  if (text === settled || !text || prefersReducedMotion()) return text

  const byLetter = text.length <= MAX_LETTERS
  // Letters stay together with their word, so lines break as they will later.
  const words = text
    .split(/(\s+)/)
    .filter(Boolean)
    .map((word) => (byLetter ? Array.from(word) : [word]))
  const count = words.reduce((sum, word) => sum + word.length, 0)
  const tail = words.at(-1)
  const lastLetter = count - 1 - (tail?.[0]?.trim() ? 0 : (tail?.length ?? 0))
  let index = 0

  return (
    <Fragment key={text}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((word, wordIndex) => {
          if (!word[0]?.trim()) {
            index += word.length
            return word.join("")
          }
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the text is the key
            <span className="inline-block" key={wordIndex}>
              {word.map((letter) => {
                const position = index++
                return (
                  <span
                    className={cn(
                      "inline-block animate-text-in",
                      // A shimmering parent paints its text transparent.
                      "[-webkit-text-fill-color:currentColor]"
                    )}
                    key={position}
                    onAnimationEnd={
                      position === lastLetter
                        ? () => setSettled(text)
                        : undefined
                    }
                    style={{
                      animationDelay: `calc(var(--text-in-delay, 0ms) + ${Math.round((position / count) * STAGGER_MS)}ms)`,
                    }}
                  >
                    {letter}
                  </span>
                )
              })}
            </span>
          )
        })}
      </span>
    </Fragment>
  )
}
