import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group"
import { ArrowUp, Square } from "lucide-react"
import { type FormEvent, type KeyboardEvent, useState } from "react"

interface Props {
  isBusy: boolean
  isDisabled: boolean
  placeholder: string
  onAsk: (question: string) => void
  onStop: () => void
}

/** The small composer of a side chat: Enter asks, Escape stops the reply. */
export function SideChatComposer({
  isBusy,
  isDisabled,
  placeholder,
  onAsk,
  onStop,
}: Props) {
  const [text, setText] = useState("")
  const canAsk = !isBusy && !isDisabled && Boolean(text.trim())

  function submit(event?: FormEvent): void {
    event?.preventDefault()
    if (!canAsk) return
    onAsk(text)
    setText("")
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
    <form className="shrink-0 p-2" onSubmit={submit}>
      <InputGroup>
        <InputGroupTextarea
          aria-label="Side question"
          autoFocus
          className="max-h-40 min-h-10"
          disabled={isDisabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          value={text}
        />
        <InputGroupAddon align="inline-end" className="self-end pb-1.5">
          {isBusy ? (
            <InputGroupButton
              aria-label="Stop"
              onClick={onStop}
              size="icon-xs"
              title="Stop"
              variant="secondary"
            >
              <Square className="fill-current" />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              aria-label="Ask"
              disabled={!canAsk}
              size="icon-xs"
              title="Ask"
              type="submit"
              variant="default"
            >
              <ArrowUp />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}
