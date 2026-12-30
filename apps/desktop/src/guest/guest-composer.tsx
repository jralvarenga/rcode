import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { Textarea } from "@repo/ui/components/textarea"
import { toast } from "@repo/ui/components/toast"
import { ArrowUp, Paperclip, X } from "lucide-react"
import { useRef, useState } from "react"

import { submit, upload } from "@/guest/api"
import { GUEST_LIMITS } from "@/models/guest"

interface Props {
  shareId: string
  /** Messages that wait for the person, which hold back new ones. */
  waiting: number
  /** Bytes of files that wait already. */
  waitingBytes: number
}

function sizeOf(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function showError(error: unknown, title: string): void {
  toast.error(title, {
    description: error instanceof Error ? error.message : undefined,
  })
}

/** Writes a message for the person, which waits until they send it on. */
export function GuestComposer({ shareId, waiting, waitingBytes }: Props) {
  const [text, setText] = useState("")
  const [files, setFiles] = useState<File[]>([])
  const [isSending, setSending] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const bytes = files.reduce((total, file) => total + file.size, 0)
  const isFull = waiting >= GUEST_LIMITS.pending
  const isLong = text.length > GUEST_LIMITS.text
  const canSend =
    !isSending &&
    !isFull &&
    !isLong &&
    (text.trim().length > 0 || files.length > 0)

  function add(picked: FileList | null): void {
    if (!picked) return
    const next = [...files, ...Array.from(picked)]
    const total = next.reduce((sum, file) => sum + file.size, 0)
    if (next.length > GUEST_LIMITS.files) {
      toast.error("A message takes 4 files at most")
      return
    }
    if (total > GUEST_LIMITS.messageBytes) {
      toast.error("A message takes 10 MB of files at most")
      return
    }
    if (total + waitingBytes > GUEST_LIMITS.waitingBytes) {
      toast.error("Too many files wait already", {
        description: "Try again once your earlier messages are answered.",
      })
      return
    }
    setFiles(next)
  }

  async function send(): Promise<void> {
    if (!canSend) return
    setSending(true)
    try {
      const ids: string[] = []
      for (const file of files) ids.push(await upload(shareId, file))
      await submit(shareId, text, ids)
      setText("")
      setFiles([])
    } catch (error) {
      showError(error, "Couldn’t send your message")
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-2 rounded-2xl border bg-card p-2 shadow-sm focus-within:ring-3 focus-within:ring-ring/30"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 px-1 pt-1">
          {files.map((file, index) => (
            <li
              className="flex max-w-full items-center gap-1.5 rounded-lg border py-1 pr-1 pl-2 text-xs"
              key={`${file.name}-${file.size}-${file.lastModified}`}
            >
              <Paperclip
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground"
              />
              <span className="truncate">{file.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {sizeOf(file.size)}
              </span>
              <Button
                aria-label={`Remove ${file.name}`}
                disabled={isSending}
                onClick={() => setFiles(files.filter((_, at) => at !== index))}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Textarea
        aria-label="Message"
        className="max-h-48 min-h-11 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
        disabled={isSending || isFull}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            void send()
          }
        }}
        placeholder={
          isFull
            ? "Your messages wait for an answer"
            : "Write a message. It waits until the host sends it on."
        }
        value={text}
      />
      <div className="flex items-center gap-2">
        <input
          className="sr-only"
          multiple
          onChange={(event) => {
            add(event.target.files)
            event.target.value = ""
          }}
          ref={picker}
          tabIndex={-1}
          type="file"
        />
        <Button
          aria-label="Attach files"
          disabled={isSending || isFull || files.length >= GUEST_LIMITS.files}
          onClick={() => picker.current?.click()}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <Paperclip />
        </Button>
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {isLong
            ? `${text.length - GUEST_LIMITS.text} characters too long`
            : files.length
              ? `${files.length} of 4 files · ${sizeOf(bytes)}`
              : "Up to 4 files, 10 MB"}
        </p>
        <Button
          aria-label="Send"
          disabled={!canSend}
          size="icon-sm"
          type="submit"
        >
          {isSending ? <Spinner /> : <ArrowUp />}
        </Button>
      </div>
    </form>
  )
}
