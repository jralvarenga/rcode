import { Input } from "@repo/ui/components/input"
import { type KeyboardEvent, useEffect, useRef } from "react"

interface Props {
  title: string
  /** Gets nothing when it was cancelled. */
  onDone: (title?: string) => void
}

/** Renames a chat in its own row. Enter or leaving saves, Escape cancels. */
export function ChatRename({ title, onDone }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const isDone = useRef(false)

  // The menu that opened this is still closing.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  /** Removing the field also blurs it, which mustn't save after Escape. */
  function finish(next?: string): void {
    if (isDone.current) return
    isDone.current = true
    onDone(next)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return
    if (event.key === "Enter") finish(event.currentTarget.value)
    if (event.key === "Escape") finish()
  }

  return (
    <Input
      aria-label="Chat name"
      className="h-8 rounded-lg pr-2 pl-[calc(2rem-1px)] text-sm md:text-sm"
      defaultValue={title}
      maxLength={80}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={handleKeyDown}
      ref={inputRef}
    />
  )
}
