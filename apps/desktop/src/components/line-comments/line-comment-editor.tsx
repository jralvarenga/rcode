import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { Textarea } from "@repo/ui/components/textarea"
import {
  type KeyboardEvent,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { hasModifier, isMac } from "@/lib/platform"

interface Props {
  /** Says what is written, like `Comment on +12 to +15`. */
  label: string
  /** Keeps what is written while the editor is out of view. */
  text: RefObject<string>
  placeholder?: string
  submitLabel: string
  onSubmit: (text: string) => void
  /** Another thing to do with it, beside the main one. */
  other?: {
    label: string
    /** Whether it makes sense without any text. */
    allowsEmpty?: boolean
    onAction: (text: string) => void
  }
  isPending?: boolean
  onCancel: () => void
}

/** Writes a comment right under the lines it's about. */
export function LineCommentEditor({
  label,
  text,
  placeholder = "Add a comment…",
  submitLabel,
  onSubmit,
  other,
  isPending = false,
  onCancel,
}: Props) {
  const [draft, setDraft] = useState(text.current)
  const input = useRef<HTMLTextAreaElement>(null)
  const written = draft.trim()

  // The diff puts its row in place first, or focusing would scroll it.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const node = input.current
      node?.focus({ preventScroll: true })
      node?.setSelectionRange(node.value.length, node.value.length)
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  function submit(): void {
    if (written && !isPending) onSubmit(written)
  }

  function handleKeyDown(event: KeyboardEvent): void {
    // Escape that ends an accent or a candidate isn't for the page either.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      event.stopPropagation()
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    } else if (event.key === "Enter" && hasModifier(event)) {
      event.preventDefault()
      event.stopPropagation()
      submit()
    }
  }

  return (
    // The diff hides carets and selections, and takes pointers for its lines.
    // biome-ignore lint/a11y/useSemanticElements: a fieldset can't be its box
    <div
      className="flex flex-col rounded-xl border border-ring/40 bg-card font-sans whitespace-normal text-card-foreground caret-foreground shadow-xs selection:bg-link/25"
      contentEditable={false}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
      role="group"
    >
      <Textarea
        aria-label={label}
        className="max-h-60 min-h-16 scroll-fade resize-none border-0 bg-transparent px-3 py-2 shadow-none select-text focus-visible:ring-0 md:text-sm dark:bg-transparent"
        onChange={(event) => {
          text.current = event.target.value
          setDraft(event.target.value)
        }}
        placeholder={placeholder}
        // Disabling it would drop the focus.
        readOnly={isPending}
        ref={input}
        value={draft}
      />
      <div className="flex flex-wrap items-center justify-end gap-1 p-1.5 pt-0">
        <span className="mr-auto pl-1.5 text-xs text-muted-foreground">
          {isMac ? "⌘↵" : "Ctrl+Enter"} to {submitLabel.toLowerCase()}
        </span>
        <Button onClick={onCancel} size="xs" variant="ghost">
          Cancel
        </Button>
        {other && (
          <Button
            disabled={isPending || (!written && !other.allowsEmpty)}
            onClick={() => other.onAction(written)}
            size="xs"
            variant="outline"
          >
            {other.label}
          </Button>
        )}
        <Button disabled={!written || isPending} onClick={submit} size="xs">
          {isPending && <Spinner />}
          {submitLabel}
        </Button>
      </div>
    </div>
  )
}
