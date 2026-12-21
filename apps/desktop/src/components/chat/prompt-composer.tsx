import { AttachmentGroup } from "@repo/ui/components/attachment"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group"
import { cn } from "@repo/ui/lib/utils"
import { ArrowUp, Plus, Upload } from "lucide-react"
import {
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { AttachmentTile } from "@/components/chat/attachment-tile"
import { ModelPicker } from "@/components/chat/model-picker"
import { VoiceControl } from "@/components/chat/voice-control"
import type { ChatAttachment, ChatModel, Effort } from "@/models/chat"

interface Props {
  docked: boolean
  model: ChatModel
  effort: Effort | undefined
  text: string
  attachments: ChatAttachment[]
  notice: string
  isDragging: boolean
  inputRef: Ref<HTMLTextAreaElement>
  onTextChange: (text: string) => void
  onModelChange: (model: ChatModel) => void
  onEffortChange: (effort: Effort) => void
  onAdd: (files: File[]) => void
  onRemove: (id: string) => void
  onSend: () => void
}

const compactStartInset = 44
const compactEndGap = 16
const expandedPaddingX = 12
const morphTiming: KeyframeAnimationOptions = {
  duration: 240,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
}

interface ComposerMetrics {
  groupHeight: number
  radius: string
  attachHeight: number
  textareaHeight: number
  marginBottom: string
  paddingLeft: string
  paddingRight: string
  paddingBottom: string
}

let measureContext: CanvasRenderingContext2D | null | undefined

/** Returns a shared 2D canvas context for single-line width measurement. */
function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext !== undefined) return measureContext
  measureContext =
    typeof document === "undefined"
      ? null
      : document.createElement("canvas").getContext("2d")
  return measureContext
}

/** Returns whether a follow-up draft still fits on one compact composer line. */
function fitsCompactLine(text: string, width: number, font: string): boolean {
  if (!text) return true
  if (text.includes("\n") || width <= 0) return false
  const context = getMeasureContext()
  if (!context || !font) return text.length < 48
  context.font = font
  return context.measureText(text).width <= width
}

/** Reads the live geometry and animated box styles of the composer slots. */
function readMetrics(
  group: HTMLElement,
  attach: HTMLElement,
  textarea: HTMLTextAreaElement
): ComposerMetrics {
  const groupStyle = getComputedStyle(group)
  const textareaStyle = getComputedStyle(textarea)
  return {
    groupHeight: group.getBoundingClientRect().height,
    radius: groupStyle.borderTopLeftRadius,
    attachHeight: attach.getBoundingClientRect().height,
    textareaHeight: textarea.getBoundingClientRect().height,
    marginBottom: textareaStyle.marginBottom,
    paddingLeft: textareaStyle.paddingLeft,
    paddingRight: textareaStyle.paddingRight,
    paddingBottom: textareaStyle.paddingBottom,
  }
}

/** Returns whether the user prefers reduced motion. */
function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
}

/** Assigns a textarea node to a callback or object ref. */
function assignRef(
  ref: Ref<HTMLTextAreaElement> | undefined,
  node: HTMLTextAreaElement | null
): void {
  if (!ref) return
  if (typeof ref === "function") ref(node)
  else ref.current = node
}

/** Composes shadcn’s prompt-input pattern around the local chat draft. */
export function PromptComposer({
  docked,
  model,
  effort,
  text,
  attachments,
  notice,
  isDragging,
  inputRef,
  onTextChange,
  onModelChange,
  onEffortChange,
  onAdd,
  onRemove,
  onSend,
}: Props) {
  const formRef = useRef<HTMLFormElement>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const groupRef = useRef<HTMLDivElement>(null)
  const attachRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const animationsRef = useRef<Animation[]>([])
  const lastMetricsRef = useRef<ComposerMetrics | null>(null)
  const prevDockedRef = useRef(docked)
  const [groupWidth, setGroupWidth] = useState(0)
  const [endWidth, setEndWidth] = useState(212)
  const [font, setFont] = useState("")
  const canSend = Boolean(text.trim() || attachments.length)
  const endInset = endWidth + compactEndGap
  const availableCompactWidth = groupWidth - compactStartInset - endInset
  const fitsSingleLine =
    !text ||
    (!text.includes("\n") &&
      (availableCompactWidth <= 0 ||
        fitsCompactLine(text, availableCompactWidth, font)))
  const compact = docked && attachments.length === 0 && fitsSingleLine
  const prevCompactRef = useRef(compact)

  useLayoutEffect(() => {
    const group = groupRef.current
    const end = endRef.current
    const textarea = textareaRef.current
    if (!group || !end || !textarea) return

    const style = getComputedStyle(textarea)
    setFont(`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`)

    /** Tracks container and toolbar widths without reading mid-transition padding. */
    function measure(): void {
      if (group) setGroupWidth(group.clientWidth)
      if (end) setEndWidth(end.offsetWidth)
      if (
        animationsRef.current.length === 0 &&
        groupRef.current &&
        attachRef.current &&
        textareaRef.current
      ) {
        lastMetricsRef.current = readMetrics(
          groupRef.current,
          attachRef.current,
          textareaRef.current
        )
      }
    }

    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(group)
    observer.observe(end)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    return () => {
      for (const animation of animationsRef.current) animation.cancel()
      animationsRef.current = []
    }
  }, [])

  useLayoutEffect(() => {
    const group = groupRef.current
    const attach = attachRef.current
    const textarea = textareaRef.current
    if (!group || !attach || !textarea) return

    const wasDocked = prevDockedRef.current
    const wasCompact = prevCompactRef.current
    prevDockedRef.current = docked
    prevCompactRef.current = compact

    if (!docked || !wasDocked) {
      for (const animation of animationsRef.current) animation.cancel()
      animationsRef.current = []
      lastMetricsRef.current = readMetrics(group, attach, textarea)
      return
    }

    if (wasCompact === compact) {
      return
    }

    const from =
      animationsRef.current.length > 0
        ? readMetrics(group, attach, textarea)
        : lastMetricsRef.current

    for (const animation of animationsRef.current) animation.cancel()
    animationsRef.current = []

    const to = readMetrics(group, attach, textarea)
    lastMetricsRef.current = to

    if (
      !from ||
      prefersReducedMotion() ||
      typeof group.animate !== "function"
    ) {
      return
    }

    const running: Animation[] = [
      group.animate(
        [
          {
            height: `${from.groupHeight}px`,
            borderRadius: from.radius,
            overflow: "hidden",
          },
          {
            height: `${to.groupHeight}px`,
            borderRadius: to.radius,
            overflow: "hidden",
          },
        ],
        morphTiming
      ),
      textarea.animate(
        [
          {
            height: `${from.textareaHeight}px`,
            minHeight: "0px",
            marginBottom: from.marginBottom,
            paddingLeft: from.paddingLeft,
            paddingRight: from.paddingRight,
            paddingBottom: from.paddingBottom,
            overflowY: "hidden",
          },
          {
            height: `${to.textareaHeight}px`,
            minHeight: "0px",
            marginBottom: to.marginBottom,
            paddingLeft: to.paddingLeft,
            paddingRight: to.paddingRight,
            paddingBottom: to.paddingBottom,
            overflowY: "hidden",
          },
        ],
        morphTiming
      ),
    ]

    if (from.attachHeight !== to.attachHeight) {
      running.push(
        attach.animate(
          [
            {
              height: `${from.attachHeight}px`,
              opacity: from.attachHeight > 0 ? 1 : 0,
              overflow: "hidden",
            },
            {
              height: `${to.attachHeight}px`,
              opacity: to.attachHeight > 0 ? 1 : 0,
              overflow: "hidden",
            },
          ],
          morphTiming
        )
      )
    }

    animationsRef.current = running
    running[0]?.addEventListener("finish", () => {
      if (animationsRef.current !== running) return
      animationsRef.current = []
      if (groupRef.current && attachRef.current && textareaRef.current) {
        lastMetricsRef.current = readMetrics(
          groupRef.current,
          attachRef.current,
          textareaRef.current
        )
      }
    })
  }, [compact, docked])

  /** Submits the form from the keyboard or the send button. */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (canSend) onSend()
  }

  /** Preserves Shift+Enter line breaks and IME candidate confirmation. */
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return
    event.preventDefault()
    formRef.current?.requestSubmit()
  }

  /** Adds pasted files while allowing any accompanying plain text through. */
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    const files = Array.from(event.clipboardData.files)
    if (!files.length) return
    if (!event.clipboardData.getData("text/plain")) event.preventDefault()
    onAdd(files)
  }

  /** Allows a removed file to be picked again from the system chooser. */
  function handlePick(event: ChangeEvent<HTMLInputElement>): void {
    onAdd(Array.from(event.currentTarget.files ?? []))
    event.currentTarget.value = ""
  }

  /** Keeps the parent and local textarea refs in sync. */
  function setTextarea(node: HTMLTextAreaElement | null): void {
    textareaRef.current = node
    assignRef(inputRef, node)
  }

  return (
    <form
      aria-label="Chat composer"
      className="relative [view-transition-name:chat-composer]"
      onSubmit={submit}
      ref={formRef}
    >
      <input
        hidden
        multiple
        onChange={handlePick}
        ref={pickerRef}
        type="file"
      />
      <InputGroup
        className={cn(
          "h-auto flex-col items-stretch border-0 bg-card shadow-sm ring-1 ring-input dark:bg-card",
          compact ? "rounded-[22px]" : "rounded-2xl",
          isDragging && "ring-2 ring-ring"
        )}
        ref={groupRef}
      >
        <div className="w-full" ref={attachRef}>
          {attachments.length > 0 && (
            <InputGroupAddon
              align="block-start"
              className="cursor-default px-2.5 pt-2 pb-0"
            >
              <AttachmentGroup className="w-full items-start gap-2 px-0.5">
                {attachments.map((attachment) => (
                  <AttachmentTile
                    attachment={attachment}
                    key={attachment.id}
                    onRemove={onRemove}
                  />
                ))}
              </AttachmentGroup>
            </InputGroupAddon>
          )}
        </div>
        <InputGroupTextarea
          aria-label="Message"
          className={cn(
            "relative z-0 max-h-[28svh] w-full overflow-y-auto text-base leading-6 md:text-base",
            compact
              ? "-mb-11 min-h-11 overflow-y-hidden pt-2.5 pb-2.5"
              : "mb-0 min-h-16 pt-2.5 pb-1"
          )}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={
            docked
              ? "Send follow-up"
              : "Plan, Build, / for skills, @ for context"
          }
          ref={setTextarea}
          rows={1}
          style={{
            paddingLeft: compact ? compactStartInset : expandedPaddingX,
            paddingRight: compact ? endInset : expandedPaddingX,
          }}
          value={text}
        />
        <InputGroupAddon
          align="block-end"
          className="pointer-events-none relative z-10 h-11 w-full cursor-default items-center justify-between px-2 py-0"
        >
          <div className="pointer-events-auto flex items-center">
            <InputGroupButton
              aria-label="Attach files"
              className="size-7 shrink-0 rounded-full"
              onClick={() => pickerRef.current?.click()}
              size="icon-sm"
              variant={compact ? "ghost" : "secondary"}
            >
              <Plus />
            </InputGroupButton>
          </div>
          <div
            className="pointer-events-auto flex items-center gap-1"
            ref={endRef}
          >
            <ModelPicker
              effort={effort}
              model={model}
              onEffortChange={onEffortChange}
              onModelChange={onModelChange}
            />
            <VoiceControl mode="dictation" />
            {canSend ? (
              <InputGroupButton
                aria-label="Send message"
                className="size-7 shrink-0 rounded-full"
                size="icon-sm"
                type="submit"
                variant="default"
              >
                <ArrowUp />
              </InputGroupButton>
            ) : (
              <VoiceControl mode="voice" />
            )}
          </div>
        </InputGroupAddon>
        {isDragging && (
          <div
            className={cn(
              "pointer-events-none absolute inset-1 z-30 flex items-center justify-center gap-2 border border-dashed border-ring bg-card/95 text-sm font-medium",
              compact ? "rounded-[18px]" : "rounded-xl"
            )}
          >
            <Upload aria-hidden="true" className="size-4" />
            Drop to attach
          </div>
        )}
      </InputGroup>
      <p
        className={cn(
          "text-xs text-muted-foreground",
          notice ? "mt-2 px-1" : "sr-only"
        )}
        role="status"
      >
        {notice}
      </p>
    </form>
  )
}
