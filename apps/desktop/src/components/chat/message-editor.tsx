import { Button } from "@repo/ui/components/button"
import { Textarea } from "@repo/ui/components/textarea"
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { SecretChip } from "@/components/chat/secret-chip"
import { useChatBusy } from "@/contexts/chat/busy-context"
import { morphTiming, prefersReducedMotion } from "@/lib/chat/motion"
import { showError } from "@/lib/errors"
import { detectSecrets } from "@/lib/secrets/detect"
import {
  addPastedSecrets,
  clearPastedSecrets,
  sendPastedSecrets,
  useDraftSecrets,
} from "@/lib/secrets/pasted"

interface Props {
  text: string
  /** The size of the bubble it takes the place of, to grow out of it. */
  from: { width: number; height: number } | undefined
  /** Whether it can be sent without any text, for its files. */
  allowsEmpty: boolean
  /** Where its pasted keys are held, apart from the composer's. */
  secretsDraft: string
  onSend: (text: string) => void
  onCancel: () => void
}

/**
 * Edits a sent message where it is. Sending replaces it and what came after,
 * which can't be undone, so it says so.
 */
export function MessageEditor({
  text,
  from,
  allowsEmpty,
  secretsDraft,
  onSend,
  onCancel,
}: Props) {
  // Whether the agent works, so what it's doing can't be replaced.
  const isBusy = useChatBusy()
  const [draft, setDraft] = useState(text)
  const [isSaving, setSaving] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const secrets = useDraftSecrets(secretsDraft)
  const canSend =
    !isBusy &&
    !isSaving &&
    (allowsEmpty || Boolean(draft.trim()) || secrets.length > 0)

  // Keys that weren't sent go with the editor.
  useEffect(() => () => clearPastedSecrets(secretsDraft), [secretsDraft])

  // Only what shows of it grows, so the messages below don't reflow with it.
  // The text glides from where it was in the bubble, and the rest fades in.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box || !from || prefersReducedMotion()) return
    const { width, height } = box.getBoundingClientRect()
    const below = Math.max(height - from.height, 0)
    const beside = Math.max(width - from.width, 0)
    const [input, footer] = box.children
    const running = [
      box.animate(
        [
          { clipPath: `inset(0 0 ${below}px ${beside}px round 16px)` },
          { clipPath: "inset(0 0 0 0 round 16px)" },
        ],
        morphTiming
      ),
      input?.animate(
        [{ transform: `translateX(${beside}px)` }, { transform: "none" }],
        morphTiming
      ),
      footer?.animate([{ opacity: 0 }, { opacity: 1 }], morphTiming),
    ]
    return () => {
      for (const animation of running) animation?.cancel()
    }
  }, [from])

  /** Sends, once the keys pasted in it are kept. */
  function send(): void {
    if (!canSend) return
    if (!secrets.length) {
      onSend(draft.trim())
      return
    }
    setSaving(true)
    sendPastedSecrets(secretsDraft, draft.trim()).then(
      (withKeys) => {
        // Canceled meanwhile, so what is there stays as it is.
        if (boxRef.current) onSend(withKeys)
      },
      (error: unknown) => {
        setSaving(false)
        showError(error, "Couldn’t keep the keys")
      }
    )
  }

  /** Holds known keys out of the text, as the composer does. */
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    if (isSaving) return
    const found = detectSecrets(event.clipboardData.getData("text/plain"))
    if (!found) return
    event.preventDefault()
    addPastedSecrets(
      secretsDraft,
      found.secrets.map(({ name, value, line }) => ({ name, value, line }))
    )
    if (found.text) insertText(found.text)
  }

  /** Types text where the cursor is, keeping the field's undo. */
  function insertText(inserted: string): void {
    const input = inputRef.current
    if (!input) return
    input.focus()
    if (document.execCommand("insertText", false, inserted)) return
    const { selectionStart, selectionEnd, value } = input
    setDraft(
      value.slice(0, selectionStart) + inserted + value.slice(selectionEnd)
    )
  }

  /** Sends with Enter and cancels with Escape, like a waiting follow-up. */
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  }

  return (
    <div
      className="flex w-full flex-col rounded-2xl border border-ring/40 bg-muted"
      ref={boxRef}
    >
      {secrets.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pt-2">
          {secrets.map((secret) => (
            <SecretChip
              draftId={secretsDraft}
              key={secret.id}
              onPasteAsIs={insertText}
              secret={secret}
              taken={secrets
                .filter(({ id }) => id !== secret.id)
                .map(({ name }) => name)}
            />
          ))}
        </div>
      )}
      <Textarea
        aria-label="Edit message"
        autoFocus
        className="max-h-80 min-h-0 scroll-fade resize-none border-0 bg-transparent px-3.5 py-2 leading-relaxed shadow-none focus-visible:ring-0 md:text-sm dark:bg-transparent"
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => {
          const end = event.currentTarget.value.length
          event.currentTarget.setSelectionRange(end, end)
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        readOnly={isSaving}
        ref={inputRef}
        value={draft}
      />
      <div className="flex items-center justify-end gap-1 p-1.5 pt-0">
        <span className="mr-auto pl-2 text-xs text-muted-foreground">
          {isBusy
            ? "You can send it when the agent finishes"
            : "Replaces everything below. Changed files stay."}
        </span>
        <Button onClick={onCancel} size="xs" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!canSend} onClick={send} size="xs">
          Send
        </Button>
      </div>
    </div>
  )
}
