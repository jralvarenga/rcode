import {
  type KeyboardEvent,
  type RefObject,
  useId,
  useRef,
  useState,
} from "react"
import type {
  PickerAction,
  PickerRow,
  PickerView,
} from "@/components/chat/composer-picker"
import {
  composerTrigger,
  findTokens,
  isSameMention,
  type Range,
  toToken,
  withoutModes,
} from "@/lib/chat/mentions"
import type { Mention } from "@/models/chat"

interface Options {
  input: RefObject<HTMLTextAreaElement | null>
  text: string
  mentions: Mention[]
  onChange: (text: string, mentions: Mention[]) => void
  onAction: (action: PickerAction) => void
}

/** Keeps popover navigation and atomic draft references in the textarea. */
export function useComposerPicker({
  input,
  text,
  mentions,
  onChange,
  onAction,
}: Options) {
  const id = useId()
  const [selection, setSelection] = useState<Range>()
  const [dismissed, setDismissed] = useState<string>()
  const [menu, setMenu] = useState<PickerView>()
  const [search, setSearch] = useState("")
  const [highlight, setHighlight] = useState<{ index: number; key: string }>()
  const range = useRef<Range>(undefined)
  const parent = useRef<{ view?: PickerView; query: string; index: number }>(
    undefined
  )
  const prefix =
    selection?.start === selection?.end && selection
      ? composerTrigger(text, selection.end)
      : undefined
  const signature = prefix && `${prefix.start}:${prefix.kind}:${prefix.query}`
  const trigger = signature === dismissed ? undefined : prefix
  const view = menu ?? trigger?.kind
  const query = menu ? search : (trigger?.query ?? "")
  const listKey = `${view}:${query}`

  function readSelection(element: HTMLTextAreaElement): Range {
    return { start: element.selectionStart, end: element.selectionEnd }
  }

  function track(element: HTMLTextAreaElement): void {
    setSelection(readSelection(element))
  }

  function close(): void {
    setDismissed(signature)
    parent.current = undefined
    setMenu(undefined)
    setHighlight(undefined)
  }

  function openMenu(): void {
    if (menu) {
      close()
      return
    }
    range.current = input.current ? readSelection(input.current) : undefined
    switchMenu("menu")
  }

  function switchMenu(next: PickerView): void {
    setMenu(next)
    setSearch("")
    setHighlight(undefined)
  }

  function goBack(): void {
    const previous = parent.current
    if (!previous) {
      close()
      input.current?.focus({ preventScroll: true })
      return
    }
    parent.current = undefined
    setMenu(previous.view)
    setSearch(previous.query)
    setHighlight({
      index: previous.index,
      key: `${previous.view ?? trigger?.kind}:${previous.query}`,
    })
    if (!previous.view) input.current?.focus({ preventScroll: true })
  }

  function write(next: string, nextMentions: Mention[], caret: number): void {
    const selected = { start: caret, end: caret }
    const picked = nextMentions.filter((mention) =>
      next.includes(toToken(mention))
    )
    onChange(next, picked)
    setSelection(selected)
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true })
      input.current?.setSelectionRange(caret, caret)
    })
  }

  function change(element: HTMLTextAreaElement): void {
    setDismissed(undefined)
    track(element)
    onChange(
      element.value,
      mentions.filter((mention) => element.value.includes(toToken(mention)))
    )
  }

  function pick(row: PickerRow): void {
    if (row.view) {
      range.current = menu ? range.current : trigger
      parent.current = { view: menu, query, index: highlight?.index ?? 0 }
      switchMenu(row.view)
      return
    }
    const target = menu ? range.current : trigger
    const { start, end } = target ??
      selection ?? { start: text.length, end: text.length }
    const remaining = text.slice(0, start) + text.slice(end)
    close()
    if (row.action) {
      if (target && (trigger || text.slice(start, end).startsWith("/"))) {
        onChange(remaining, mentions)
      }
      onAction(row.action)
      return
    }
    const mention = row.mention
    if (!mention) return
    const nextMentions = [
      ...mentions.filter((item) => !isSameMention(item, mention)),
      mention,
    ]
    const token = toToken(mention)
    if (mention.kind === "mode") {
      write(
        `${token} ${withoutModes(remaining, mentions).replace(/^[ \t\r\n]+/, "")}`,
        nextMentions,
        token.length + 1
      )
      return
    }
    const before = text.slice(0, start)
    const after = text.slice(end).replace(/^ /, "")
    const head = before && !/\s$/.test(before) ? `${before} ` : before
    write(
      `${head}${token} ${after}`,
      nextMentions,
      head.length + token.length + 1
    )
  }

  function activeIndex(rows: PickerRow[]): number {
    return highlight?.key === listKey && highlight.index < rows.length
      ? highlight.index
      : 0
  }

  function hover(index: number): void {
    setHighlight({ index, key: listKey })
  }

  function navigateList(
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    rows: PickerRow[]
  ): boolean {
    if (!view || event.nativeEvent.isComposing || event.keyCode === 229)
      return false
    const active = activeIndex(rows)
    if (event.key === "Escape") {
      goBack()
    } else if (event.key === "ArrowLeft" && parent.current && !query) {
      goBack()
    } else if (
      event.key === "ArrowRight" &&
      menu &&
      !query &&
      rows[active]?.view
    ) {
      pick(rows[active])
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (rows.length)
        hover(
          (active + (event.key === "ArrowDown" ? 1 : rows.length - 1)) %
            rows.length
        )
    } else if (
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      (event.key === "Enter" || (event.key === "Tab" && rows.length))
    ) {
      const row = rows[active]
      if (row) pick(row)
    } else {
      return false
    }
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  function editReference(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (
      !mentions.length ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return false
    const element = event.currentTarget
    const { start, end } = readSelection(element)
    const spans = findTokens(text, mentions)
    const moving =
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      !event.shiftKey
    if (moving && start === end) {
      const left = event.key === "ArrowLeft"
      const span = spans.find((span) =>
        left
          ? start > span.start && start <= span.end
          : start >= span.start && start < span.end
      )
      if (!span) return false
      const caret = left ? span.start : span.end
      element.setSelectionRange(caret, caret)
      track(element)
    } else if (event.key === "Backspace" || event.key === "Delete") {
      const from =
        start === end && event.key === "Backspace" ? start - 1 : start
      const to = start === end && event.key === "Delete" ? end + 1 : end
      const hit = spans.filter((span) => span.start < to && span.end > from)
      if (!hit.length) return false
      const first = Math.min(from, hit[0]?.start ?? from)
      const last = Math.max(to, hit.at(-1)?.end ?? to)
      const empty = start === end && text[last] === " " ? last + 1 : last
      write(text.slice(0, first) + text.slice(empty), mentions, first)
    } else {
      return false
    }
    event.preventDefault()
    return true
  }

  return {
    activeIndex,
    change,
    close,
    editReference,
    hover,
    id,
    menu,
    navigateList,
    openMenu,
    pick,
    query,
    setSearch,
    goBack,
    track,
    view,
  }
}
