import { AttachmentGroup } from "@repo/ui/components/attachment"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group"
import { Kbd } from "@repo/ui/components/kbd"
import { cn } from "@repo/ui/lib/utils"
import { Plus, Upload } from "lucide-react"
import {
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { AddSecretDialog } from "@/components/chat/add-secret-dialog"
import { AttachmentTile } from "@/components/chat/attachment-tile"
import {
  ComposerPicker,
  type PickerAction,
  useComposerRows,
} from "@/components/chat/composer-picker"
import { ReferenceIcon } from "@/components/chat/composer-reference"
import { DictationControl } from "@/components/chat/dictation-control"
import { ModelPicker } from "@/components/chat/model-picker"
import { SecretChip } from "@/components/chat/secret-chip"
import { SendControl } from "@/components/chat/send-control"
import type { AgentModels } from "@/hooks/agents/use-agent-models"
import { useComposerPicker } from "@/hooks/chat/use-composer-picker"
import type { ComposerMetrics } from "@/lib/chat/composer-entry"
import {
  ICON_SPACE,
  normalizeIconSpace,
  readTokens,
  splitTokens,
  storeIconSpace,
  toReference,
} from "@/lib/chat/mentions"
import {
  morphTiming,
  prefersReducedMotion,
  sendTiming,
} from "@/lib/chat/motion"
import { hasModifier } from "@/lib/platform"
import { detectSecrets } from "@/lib/secrets/detect"
import { addPastedSecrets, useDraftSecrets } from "@/lib/secrets/pasted"
import type { AgentCommand } from "@/models/agents/extras"
import type { ChatAttachment, ChatModel, Mention } from "@/models/chat"

interface Props {
  docked: boolean
  isBusy: boolean
  agents: AgentModels[]
  model: ChatModel | undefined
  effort: string | undefined
  text: string
  attachments: ChatAttachment[]
  isDragging: boolean
  inputRef: Ref<HTMLTextAreaElement>
  mentions?: Mention[]
  folder?: string
  commands?: AgentCommand[]
  chats?: { id: string; title: string }[]
  /**
   * The draft whose pasted keys this composer holds out of the text. Without
   * it, keys are pasted as they are.
   */
  secretsDraft?: string
  /** Whether nothing can be typed, while its keys are being kept. */
  isLocked?: boolean
  onTextChange: (text: string, mentions?: Mention[]) => void
  onArchive?: () => void
  onNewChat?: () => void
  onModelChange: (model: ChatModel) => void
  onEffortChange: (effort: string) => void
  onAdd: (files: File[]) => void
  onRemove: (id: string) => void
  /**
   * Sends the message. `isAlternate` (⌘↵, or Ctrl+Enter) asks for the other
   * follow-up behavior than the one in Settings: queue instead of steer, or
   * the reverse.
   */
  onSend: (isAlternate: boolean) => void
  onStop: () => void
  /** Overrides the empty field's hint. */
  placeholder?: string
  /**
   * What the agent predicts the person writes next, shown in the empty field.
   * Tab writes it, and Escape dismisses it.
   */
  suggestion?: string
  onSuggestionDismiss?: () => void
  /**
   * The shape of the composer this one takes over from, such as Home's pill.
   * It grows out of that shape once, when it appears.
   */
  enterFrom?: ComposerMetrics
}

const compactStartInset = 44
const compactEndGap = 16
const expandedPaddingX = 12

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

/** Animates the composer's box and its textarea from one shape to another. */
function morph(
  group: HTMLElement,
  textarea: HTMLTextAreaElement,
  from: ComposerMetrics,
  to: ComposerMetrics,
  timing: KeyframeAnimationOptions
): Animation[] {
  return [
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
      timing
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
      timing
    ),
  ]
}

/** Reads a composer's shape, for another one to take over from. */
export function captureComposer(
  form: HTMLFormElement | null
): ComposerMetrics | null {
  const group = form?.querySelector<HTMLElement>("[data-slot=input-group]")
  const attach = form?.querySelector<HTMLElement>("[data-composer-attach]")
  const textarea = form?.querySelector("textarea")
  return group && attach && textarea
    ? readMetrics(group, attach, textarea)
    : null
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
  isBusy,
  agents,
  model,
  effort,
  text: draftText,
  attachments,
  isDragging,
  inputRef,
  mentions = [],
  folder,
  commands,
  chats = [],
  secretsDraft,
  isLocked = false,
  onTextChange,
  onArchive,
  onNewChat,
  onModelChange,
  onEffortChange,
  onAdd,
  onRemove,
  onSend,
  onStop,
  placeholder,
  suggestion,
  onSuggestionDismiss,
  enterFrom,
}: Props) {
  const text = mentions.length ? normalizeIconSpace(draftText) : draftText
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
  const [modelRequest, setModelRequest] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)
  const [isAddingSecret, setAddingSecret] = useState(false)
  const secrets = useDraftSecrets(secretsDraft)
  const picker = useComposerPicker({
    input: textareaRef,
    text,
    mentions,
    onChange: (next, picked) => onTextChange(storeIconSpace(next), picked),
    onAction: runAction,
  })
  const { rows, empty, retry } = useComposerRows({
    agent: model?.agent,
    folder,
    commands,
    chats,
    view: picker.view,
    query: picker.query,
    canArchive: Boolean(onArchive),
    canAddSecret: Boolean(secretsDraft),
  })
  const active = picker.activeIndex(rows)
  const pieces = splitTokens(text, mentions)
  const hasReferences = pieces.some((piece) => piece.mention)
  const written = readTokens(text, mentions)
  const canSend = Boolean(
    written.text ||
      ((attachments.length || secrets.length) && written.mode !== "goal")
  )

  function runAction(action: PickerAction): void {
    if (action === "attach") pickerRef.current?.click()
    if (action === "secret") setAddingSecret(true)
    if (action === "model") setModelRequest((request) => request + 1)
    if (action === "archive") onArchive?.()
    if (action === "newChat") onNewChat?.()
  }
  const endInset = endWidth + compactEndGap
  const availableCompactWidth = groupWidth - compactStartInset - endInset
  const fitsSingleLine =
    !text ||
    (!text.includes("\n") &&
      (availableCompactWidth <= 0 ||
        fitsCompactLine(text, availableCompactWidth, font)))
  const compact =
    docked && attachments.length === 0 && !secrets.length && fitsSingleLine
  const prevCompactRef = useRef(compact)
  const offered = text ? undefined : suggestion
  const suggestionId = useId()
  const enterFromRef = useRef(enterFrom)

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

    if (!docked) {
      for (const animation of animationsRef.current) animation.cancel()
      animationsRef.current = []
      lastMetricsRef.current = readMetrics(group, attach, textarea)
      return
    }

    // The first send folds the composer on its way down, in step with it.
    const timing = wasDocked ? morphTiming : sendTiming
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

    const running = morph(group, textarea, from, to, timing)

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
          timing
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

  // Grows out of the composer it takes over from, in the same movement as
  // the page carrying it to its place.
  useLayoutEffect(() => {
    const from = enterFromRef.current
    const group = groupRef.current
    const attach = attachRef.current
    const textarea = textareaRef.current
    if (!from || !group || !attach || !textarea) return
    if (prefersReducedMotion() || typeof group.animate !== "function") return
    const to = readMetrics(group, attach, textarea)
    const running = morph(group, textarea, from, to, sendTiming)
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
          sendTiming
        )
      )
    }
    animationsRef.current = running
    running[0]?.addEventListener("finish", () => {
      if (animationsRef.current === running) animationsRef.current = []
    })
    // Setting up again measures the composer at rest, not halfway.
    return () => {
      for (const animation of running) animation.cancel()
      if (animationsRef.current === running) animationsRef.current = []
    }
  }, [])

  /** Submits the form from the keyboard or the send button. */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (canSend) {
      picker.close()
      onSend(false)
    }
  }

  /**
   * Sends with Enter, or with ⌘↵ (Ctrl+Enter) for the other follow-up
   * behavior, and stops the agent with Escape. Preserves Shift+Enter line
   * breaks and IME candidate confirmation.
   */
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (picker.navigateList(event, rows) || picker.editReference(event)) return
    if (event.key === "Escape" && isBusy && !event.nativeEvent.isComposing) {
      event.preventDefault()
      onStop()
      return
    }
    // Dismissed, Tab moves the focus again.
    if (offered && !event.nativeEvent.isComposing) {
      if (event.key === "Escape") {
        event.preventDefault()
        onSuggestionDismiss?.()
        return
      }
      if (event.key === "Tab" && !event.shiftKey && !hasModifier(event)) {
        event.preventDefault()
        acceptSuggestion()
        return
      }
    }
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return
    event.preventDefault()
    if (hasModifier(event)) {
      if (canSend) onSend(true)
      return
    }
    formRef.current?.requestSubmit()
  }

  /** Writes the suggestion into the empty field, to send or edit. */
  function acceptSuggestion(): void {
    if (!offered) return
    onTextChange(offered)
    textareaRef.current?.focus({ preventScroll: true })
  }

  /** Attaches pasted files without inserting their clipboard text. */
  function copyReferences(event: ClipboardEvent<HTMLTextAreaElement>): void {
    const input = event.currentTarget
    const selected = splitTokens(
      text.slice(input.selectionStart, input.selectionEnd),
      mentions
    )
    if (!selected.some((piece) => piece.mention)) return
    event.preventDefault()
    event.clipboardData.setData(
      "text/plain",
      selected
        .map((piece) =>
          piece.mention
            ? piece.mention.kind === "mode"
              ? piece.mention.name
              : toReference(piece.mention)
            : piece.text
        )
        .join("")
    )
  }

  /**
   * Attaches pasted files, and holds known keys out of the text as chips,
   * so their values never reach the draft.
   */
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    if (isLocked) {
      event.preventDefault()
      return
    }
    const files = Array.from(event.clipboardData.files)
    if (files.length) {
      event.preventDefault()
      onAdd(files)
      return
    }
    if (!secretsDraft) return
    const found = detectSecrets(event.clipboardData.getData("text/plain"))
    if (!found) return
    event.preventDefault()
    addPastedSecrets(
      secretsDraft,
      found.secrets.map(({ name, value, line }) => ({ name, value, line }))
    )
    if (found.text) insertText(found.text)
  }

  /**
   * Types text where the cursor is, as typing would, so the field's own undo
   * and the picker follow it.
   */
  function insertText(inserted: string): void {
    const input = textareaRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    // WebKit still supports it, and it's the only way to keep undo.
    if (document.execCommand("insertText", false, inserted)) return
    const { selectionStart, selectionEnd, value } = input
    onTextChange(
      storeIconSpace(
        value.slice(0, selectionStart) + inserted + value.slice(selectionEnd)
      ),
      mentions
    )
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
      className="relative"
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
        <div className="w-full" data-composer-attach ref={attachRef}>
          {secretsDraft && secrets.length > 0 && (
            <InputGroupAddon
              align="block-start"
              className="cursor-default flex-wrap gap-1.5 px-3 pt-2 pb-0"
            >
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
            </InputGroupAddon>
          )}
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
        <div className="relative w-full">
          {hasReferences && (
            <div
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-0 overflow-hidden text-sm leading-6",
                compact ? "pt-2.5 pb-2.5" : "pt-2.5 pb-1"
              )}
              style={{
                paddingLeft: compact ? compactStartInset : expandedPaddingX,
                paddingRight: compact ? endInset : expandedPaddingX,
              }}
            >
              <div
                className="wrap-break-word whitespace-pre-wrap"
                style={{ translate: `0 -${scrollTop}px` }}
              >
                {pieces.map(({ text, mention, offset }) =>
                  mention ? (
                    <span className="text-link" key={`${offset}-${mention.id}`}>
                      <span className="relative inline-block whitespace-pre">
                        <span className="invisible">{ICON_SPACE}</span>
                        <span className="absolute inset-y-0 left-0.5 flex items-center">
                          <ReferenceIcon
                            className="size-3.5"
                            mention={mention}
                          />
                        </span>
                      </span>
                      {text.slice(ICON_SPACE.length)}
                    </span>
                  ) : (
                    <span key={`text-${offset}`}>{text}</span>
                  )
                )}
              </div>
            </div>
          )}
          <InputGroupTextarea
            aria-describedby={offered ? suggestionId : undefined}
            aria-label="Message"
            aria-activedescendant={
              !picker.menu && picker.view && rows[active]
                ? `${picker.id}-${active}`
                : undefined
            }
            aria-autocomplete="list"
            aria-controls={!picker.menu && picker.view ? picker.id : undefined}
            aria-expanded={Boolean(!picker.menu && picker.view)}
            role="combobox"
            className={cn(
              "relative z-0 max-h-[28svh] w-full overflow-y-auto text-sm leading-6 scroll-fade-4",
              compact
                ? "-mb-11 min-h-11 overflow-y-hidden pt-2.5 pb-2.5 scroll-fade-none"
                : "mb-0 min-h-16 pt-2.5 pb-1",
              offered && "placeholder:text-transparent",
              hasReferences &&
                "text-transparent caret-foreground selection:bg-link/25"
            )}
            onChange={(event) => picker.change(event.currentTarget)}
            onFocus={(event) => picker.track(event.currentTarget)}
            onBlur={() => {
              if (!picker.menu) picker.close()
            }}
            onSelect={(event) => picker.track(event.currentTarget)}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            onKeyDown={handleKeyDown}
            onCopy={copyReferences}
            onPaste={handlePaste}
            readOnly={isLocked}
            placeholder={
              placeholder ??
              (compact
                ? "Send follow-up"
                : "Ask anything. @ files, $ skills, / commands")
            }
            ref={setTextarea}
            rows={1}
            style={{
              paddingLeft: compact ? compactStartInset : expandedPaddingX,
              paddingRight: compact ? endInset : expandedPaddingX,
            }}
            value={text}
          />
          {offered && (
            <div
              className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start gap-2 pt-2.5 text-sm leading-6 text-muted-foreground"
              data-composer-suggestion
              style={{
                paddingLeft: compact ? compactStartInset : expandedPaddingX,
                paddingRight: compact ? endInset : expandedPaddingX,
              }}
            >
              <span
                className={cn("min-w-0", compact ? "truncate" : "line-clamp-2")}
                id={suggestionId}
              >
                {offered}
              </span>
              <button
                aria-label="Use suggested message"
                className="pointer-events-auto inline-flex h-6 shrink-0 cursor-pointer items-center rounded-sm [&:hover_kbd]:text-foreground"
                onClick={acceptSuggestion}
                onPointerDown={(event) => event.preventDefault()}
                tabIndex={-1}
                type="button"
              >
                <Kbd className="border border-border bg-transparent">⇥ Tab</Kbd>
              </button>
            </div>
          )}
        </div>
        <InputGroupAddon
          align="block-end"
          className="pointer-events-none relative z-10 h-11 w-full cursor-default items-center justify-between px-2 py-0"
        >
          <div className="pointer-events-auto flex items-center">
            <InputGroupButton
              aria-label="Add to message"
              aria-expanded={Boolean(picker.menu)}
              className="size-7 shrink-0 rounded-full"
              onClick={picker.openMenu}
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
              agents={agents}
              effort={effort}
              model={model}
              openRequest={modelRequest}
              onEffortChange={onEffortChange}
              onModelChange={onModelChange}
            />
            <DictationControl />
            <SendControl canSend={canSend} isBusy={isBusy} onStop={onStop} />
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
      <ComposerPicker
        active={active}
        anchor={groupRef}
        empty={empty}
        id={picker.id}
        onBack={picker.goBack}
        onClose={picker.close}
        onHover={picker.hover}
        onKeyDown={(event) => picker.navigateList(event, rows)}
        onPick={picker.pick}
        onQuery={picker.setSearch}
        query={picker.query}
        retry={retry}
        rows={rows}
        search={Boolean(picker.menu)}
        view={picker.view}
      />
      {secretsDraft && (
        <AddSecretDialog
          draftId={secretsDraft}
          isOpen={isAddingSecret}
          onOpenChange={setAddingSecret}
        />
      )}
    </form>
  )
}
