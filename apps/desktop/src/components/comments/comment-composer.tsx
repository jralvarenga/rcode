import { AttachmentGroup } from "@repo/ui/components/attachment"
import { Badge } from "@repo/ui/components/badge"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group"
import { Kbd } from "@repo/ui/components/kbd"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { useIsMutating, useMutation } from "@tanstack/react-query"
import { ArrowUp, Check, MessageSquare, Paperclip, PenLine } from "lucide-react"
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { AttachmentTile } from "@/components/chat/attachment-tile"
import { TurningIcon } from "@/components/turning-icon"
import { useComposerShape } from "@/hooks/chat/use-composer-shape"
import {
  composerButtonRow,
  composerField,
  composerSurface,
} from "@/lib/chat/composer-shape"
import { morphTiming, prefersReducedMotion, slideIn } from "@/lib/chat/motion"
import {
  addCommentFiles,
  type CommentDraft,
  type CommentTarget,
  clearSentComment,
  removeCommentFile,
  useCommentDraft,
  writeComment,
} from "@/lib/comments/drafts"
import { pastedText } from "@/lib/comments/paste"
import { hasModifier, isMac } from "@/lib/platform"
import { queryClient } from "@/lib/query-client"
import type { ChatAttachment } from "@/models/chat"
import type { Attaches } from "@/models/comment"

/** How long the check stays after a comment is sent. */
const SENT_FOR_MS = 1400

/** What the paperclip says it takes. */
const attachLabels: Record<Exclude<Attaches, "nothing">, string> = {
  images: "Attach images",
  media: "Attach images or videos",
  anything: "Attach files",
}

const accepted: Partial<Record<Attaches, string>> = {
  images: "image/png,image/jpeg,image/gif,image/webp",
  media: "image/*,video/*",
}

interface Props {
  target: CommentTarget
  /** How many comments show, so it makes room for the one it sent. */
  count: number
  /** Whether only the team sees it, not the customer. */
  isInternal?: boolean
  send: (text: string, files: readonly ChatAttachment[]) => Promise<void>
}

/**
 * Writes a comment on an issue or a pull request, as the account connected. It's the chat composer's
 * pill, which opens as the comment grows and folds back once it's sent.
 */
export function CommentComposer({
  target,
  count,
  isInternal = false,
  send: sendComment,
}: Props) {
  const { url, term, attaches } = target
  const { text, files } = useCommentDraft(url)
  const [isSent, setSent] = useState(false)
  const { group, end, field, isCompact, padding } = useComposerShape(
    text,
    files.length
  )
  const form = useRef<HTMLFormElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const room = useMakeRoom(form, count)
  const mutationKey = ["send-comment", url]
  const sending = useMutation({
    mutationKey,
    mutationFn: (comment: CommentDraft) =>
      sendComment(comment.text, comment.files),
    onSuccess: (_, sent) => {
      clearSentComment(url, sent)
      setSent(true)
    },
    onError: () => room.cancel(),
    meta: { errorTitle: "Couldn’t send the comment" },
  })
  // One that leaves the page while it sends finds it still sending.
  const isPending = useIsMutating({ mutationKey }) > 0
  // The one CLI that only sends images wants some text with them.
  const needsText = attaches === "images"
  const canSend =
    Boolean(text.trim() || (files.length && !needsText)) && !isPending

  useShowFiles(form, field, files.length)

  useEffect(() => {
    if (!isSent) return
    const timer = window.setTimeout(() => setSent(false), SENT_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [isSent])

  function add(files: File[]): void {
    setSent(false)
    addCommentFiles(target, files)
  }

  function send(): void {
    if (!canSend || queryClient.isMutating({ mutationKey })) return
    room.expect()
    sending.mutate({ text: text.trim(), files })
  }

  return (
    <form
      className="scroll-mb-12"
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !hasModifier(event)) return
        event.preventDefault()
        send()
      }}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
      ref={form}
    >
      <input
        accept={accepted[attaches]}
        hidden
        multiple
        onChange={(event) => {
          add(Array.from(event.target.files ?? []))
          // The same file can be chosen again after it's taken out.
          event.target.value = ""
        }}
        ref={picker}
        type="file"
      />
      <InputGroup className={composerSurface(isCompact)} ref={group}>
        {files.length > 0 && (
          <InputGroupAddon
            align="block-start"
            className="cursor-default px-2.5 pt-2 pb-0"
          >
            <AttachmentGroup
              className={cn(
                "w-full items-start gap-2 px-0.5 transition-opacity duration-200 motion-reduce:transition-none",
                isPending && "opacity-50"
              )}
            >
              {files.map((file) => (
                <AttachmentTile
                  attachment={file}
                  key={file.id}
                  onRemove={
                    isPending ? undefined : (id) => removeCommentFile(url, id)
                  }
                />
              ))}
            </AttachmentGroup>
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          aria-label={`Comment on this ${term}`}
          className={cn(
            composerField(isCompact),
            "transition-opacity duration-200 motion-reduce:transition-none",
            isPending && "opacity-50"
          )}
          onChange={(event) => {
            setSent(false)
            writeComment(url, event.target.value)
          }}
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files)
            if (!pasted.length || isPending) return
            const words = pastedText(event.clipboardData, pasted)
            // The field pastes the text itself, beside the files.
            if (!words) event.preventDefault()
            // Some apps copy a picture of the text along with it.
            else if (attaches === "nothing") return
            add(pasted)
          }}
          placeholder={
            needsText && files.length
              ? "Say something about the images"
              : "Leave a comment"
          }
          // Disabling it would take the cursor away.
          readOnly={isPending}
          ref={field}
          rows={1}
          style={padding}
          value={text}
        />
        <InputGroupAddon align="block-end" className={composerButtonRow}>
          {attaches === "nothing" ? (
            <span aria-hidden="true" className="relative size-7 shrink-0">
              <TurningIcon
                current={text ? "writing" : "empty"}
                icons={[
                  { name: "empty", icon: <MessageSquare className="size-4" /> },
                  {
                    name: "writing",
                    icon: <PenLine className="size-4" />,
                    away: "-rotate-45",
                  },
                ]}
              />
            </span>
          ) : (
            <InputGroupButton
              aria-label={attachLabels[attaches]}
              className="pointer-events-auto size-7 shrink-0 rounded-full"
              disabled={isPending}
              onClick={() => picker.current?.click()}
              size="icon-sm"
              title={attachLabels[attaches]}
              variant="ghost"
            >
              <Paperclip />
            </InputGroupButton>
          )}
          <div
            className="pointer-events-auto flex items-center gap-2"
            ref={end}
          >
            {isInternal && (
              <Badge
                className="bg-warning/10 text-warning"
                title="Only your team sees it, not the customer"
              >
                Internal
              </Badge>
            )}
            <Kbd
              aria-hidden="true"
              className={cn(
                "transition-[opacity,translate] duration-200 ease-panel motion-reduce:transition-none",
                !canSend && "translate-x-1.5 opacity-0"
              )}
            >
              {isMac ? "⌘↵" : "Ctrl ↵"}
            </Kbd>
            <SendButton
              canSend={canSend}
              state={isPending ? "sending" : isSent ? "sent" : "send"}
            />
          </div>
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}

type SendState = "send" | "sending" | "sent"

const sendLabels: Record<SendState, string> = {
  send: "Comment",
  sending: "Sending the comment",
  sent: "Comment sent",
}

/** One round button, whose arrow turns into how the sending goes. */
function SendButton({
  canSend,
  state,
}: {
  canSend: boolean
  state: SendState
}) {
  const isIdle = state === "send" && !canSend
  return (
    <InputGroupButton
      aria-disabled={!canSend}
      aria-label={sendLabels[state]}
      className={cn(
        "relative size-7 shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none",
        !canSend && "cursor-default",
        isIdle &&
          "bg-muted text-muted-foreground hover:bg-muted hover:text-muted-foreground",
        state === "sent" &&
          "bg-success/15 text-success hover:bg-success/15 hover:text-success"
      )}
      size="icon-sm"
      type={canSend ? "submit" : "button"}
      variant="default"
    >
      <TurningIcon
        current={state}
        icons={[
          { name: "send", icon: <ArrowUp />, away: "-translate-y-1.5" },
          { name: "sending", icon: <Spinner /> },
          { name: "sent", icon: <Check />, away: "translate-y-1.5" },
        ]}
      />
    </InputGroupButton>
  )
}

/** Brings the composer in view as files are added, from anywhere on the page. */
function useShowFiles(
  form: RefObject<HTMLFormElement | null>,
  field: RefObject<HTMLTextAreaElement | null>,
  files: number
): void {
  const last = useRef(files)
  useEffect(() => {
    const isAdded = files > last.current
    last.current = files
    if (!isAdded) return
    field.current?.focus({ preventScroll: true })
    // Once it has grown, or its end would stay out of view.
    const timer = window.setTimeout(
      () =>
        form.current?.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "nearest",
        }),
      Number(morphTiming.duration)
    )
    return () => window.clearTimeout(timer)
  }, [form, field, files])
}

/**
 * Slides the composer down when the comment it sent takes its place. `expect`
 * is called as one is sent and `cancel` when that fails, so other comments
 * don't move it.
 */
function useMakeRoom(
  form: RefObject<HTMLFormElement | null>,
  comments: number
): { expect: () => void; cancel: () => void } {
  const last = useRef({ comments, top: 0 })
  // The comment can arrive in the render that ends the sending, or before it.
  const isAwaited = useRef(false)
  useLayoutEffect(() => {
    if (!form.current) return
    const { comments: before, top: from } = last.current
    const top = form.current.offsetTop
    last.current = { comments, top }
    if (!isAwaited.current || comments <= before) return
    isAwaited.current = false
    if (!prefersReducedMotion()) slideIn(form.current, from - top)
  })
  return {
    expect: () => {
      isAwaited.current = true
    },
    cancel: () => {
      isAwaited.current = false
    },
  }
}
