import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@repo/ui/components/input-group"
import { cn } from "@repo/ui/lib/utils"
import {
  type FormEvent,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { SendControl } from "@/components/chat/send-control"
import type { ComposerMetrics } from "@/lib/chat/composer-entry"
import {
  COMPACT_END_GAP,
  composerButtonRow,
  composerField,
  composerSurface,
  morph,
  readFont,
  readMetrics,
  STACKED_PADDING_X,
  staysCompact,
} from "@/lib/chat/composer-shape"
import { morphTiming, prefersReducedMotion } from "@/lib/chat/motion"

interface Props {
  text: string
  isBusy: boolean
  isDisabled: boolean
  placeholder: string
  onTextChange: (text: string) => void
  onAsk: (question: string) => void
  onStop: () => void
}

/** The text's inset in the pill, which has no attach button before it. */
const compactStartInset = 16
/** The round end button, `size-7`. */
const sendSize = 28
const endInset = sendSize + COMPACT_END_GAP

/**
 * The composer of a side chat: the chat's follow-up pill with only its text
 * and end button, since side chats take text and use the chat's own model.
 * Enter asks, Shift+Enter breaks the line, and Escape stops the reply.
 */
export function SideChatComposer({
  text,
  isBusy,
  isDisabled,
  placeholder,
  onTextChange,
  onAsk,
  onStop,
}: Props) {
  const [groupWidth, setGroupWidth] = useState(0)
  const [font, setFont] = useState("")
  const groupRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const animationsRef = useRef<Animation[]>([])
  const restingRef = useRef<ComposerMetrics | null>(null)
  const canAsk = !isBusy && !isDisabled && Boolean(text.trim())
  const compact = staysCompact(
    text,
    groupWidth - compactStartInset - endInset,
    font
  )
  const wasCompactRef = useRef(compact)

  useLayoutEffect(() => {
    const group = groupRef.current
    const textarea = textareaRef.current
    if (!group || !textarea) return
    setFont(readFont(textarea))

    /** Tracks the width the text has, and the shape at rest to morph from. */
    function measure(): void {
      if (!group || !textarea) return
      setGroupWidth(group.clientWidth)
      if (!animationsRef.current.length) {
        restingRef.current = readMetrics(group, null, textarea)
      }
    }

    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(group)
    return () => {
      observer.disconnect()
      for (const animation of animationsRef.current) animation.cancel()
      animationsRef.current = []
    }
  }, [])

  // Grows into the stacked shape when the draft wraps, and folds back.
  useLayoutEffect(() => {
    const group = groupRef.current
    const textarea = textareaRef.current
    if (!group || !textarea || wasCompactRef.current === compact) return
    wasCompactRef.current = compact

    const from = animationsRef.current.length
      ? readMetrics(group, null, textarea)
      : restingRef.current
    for (const animation of animationsRef.current) animation.cancel()
    animationsRef.current = []
    const to = readMetrics(group, null, textarea)
    restingRef.current = to
    if (!from || prefersReducedMotion() || typeof group.animate !== "function")
      return

    const running = morph(group, textarea, from, to, morphTiming)
    animationsRef.current = running
    running[0]?.addEventListener("finish", () => {
      if (animationsRef.current !== running) return
      animationsRef.current = []
      restingRef.current = readMetrics(group, null, textarea)
    })
  }, [compact])

  function submit(event?: FormEvent): void {
    event?.preventDefault()
    if (!canAsk) return
    onAsk(text)
    onTextChange("")
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Escape" && isBusy) {
      event.preventDefault()
      onStop()
      return
    }
    if (event.key !== "Enter" || event.shiftKey) return
    event.preventDefault()
    submit()
  }

  return (
    <form
      aria-label="Side chat composer"
      className="mx-auto w-full max-w-[688px] shrink-0 px-6 pb-1.5"
      onSubmit={submit}
    >
      <InputGroup className={composerSurface(compact)} ref={groupRef}>
        <InputGroupTextarea
          aria-label="Side question"
          autoFocus
          className={composerField(compact)}
          disabled={isDisabled}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          ref={textareaRef}
          rows={1}
          style={{
            paddingLeft: compact ? compactStartInset : STACKED_PADDING_X,
            paddingRight: compact ? endInset : STACKED_PADDING_X,
          }}
          value={text}
        />
        <InputGroupAddon
          align="block-end"
          className={cn(composerButtonRow, "justify-end")}
        >
          <div className="pointer-events-auto flex items-center">
            <SendControl
              canSend={canAsk}
              hasVoice={false}
              isBusy={isBusy}
              isDisabled={isDisabled}
              onStop={onStop}
              sendLabel="Ask"
            />
          </div>
        </InputGroupAddon>
      </InputGroup>
      {/* As tall as the chat's row of controls, so both pills sit alike. */}
      <p className="truncate px-4 pt-1.5 text-xs leading-6 text-muted-foreground">
        Only reads. The chat it’s about never sees this.
      </p>
    </form>
  )
}
