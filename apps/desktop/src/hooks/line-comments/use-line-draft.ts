import type { CodeViewItem, SelectedLineRange } from "@pierre/diffs"
import { type RefObject, useRef, useState } from "react"

import { languageOf } from "@/lib/line-comments/format"
import {
  diffLines,
  fileLines,
  findQuoted,
  labelLines,
  type Picked,
  pickLines,
  quoteLines,
  rangeOf,
  type ShownLine,
} from "@/lib/line-comments/lines"

/** The lines a comment is being written on. */
export interface LineDraft {
  /** The item of the code view they're in. */
  itemId: string
  path: string
  label: string
  quote: string
  language: string
  index: number
}

type Selection = { id: string; range: SelectedLineRange } | null

/**
 * Lets someone pick lines of a code view, by dragging over their numbers or
 * with the `+` beside them, and write one comment at a time on them.
 */
export function useLineDraft<T>(items: readonly CodeViewItem<T>[]) {
  const [draft, setDraft] = useState<LineDraft>()
  const [selected, setSelected] = useState<Selection>(null)
  // Apart from the editor, which goes away when its lines scroll out of view.
  const text = useRef("")

  const item = draft && items.find(({ id }) => id === draft.itemId)
  // Its file isn't there anymore, so there is nothing left to comment on.
  if (draft && !item) close()
  const lines = item && linesOf(item)
  const picked = draft && lines && placeDraft(lines, draft)

  function close(): void {
    setDraft(undefined)
    setSelected(null)
  }

  function begin(
    range: SelectedLineRange | null,
    { item }: { item: CodeViewItem<T> }
  ): void {
    if (!range || draft) return
    const lines = linesOf(item)
    const picked = pickLines(lines, range)
    if (!picked) return
    const path = item.type === "diff" ? item.fileDiff.name : item.file.name
    text.current = ""
    setDraft({
      itemId: item.id,
      path,
      label: labelLines(lines, picked),
      quote: quoteLines(lines, picked),
      language: item.type === "diff" ? "diff" : languageOf(path),
      index: picked.start,
    })
    const shown = rangeOf(lines, picked)
    setSelected(shown ? { id: item.id, range: shown } : null)
  }

  return {
    draft,
    /** Where its lines are now, which a refresh can have moved. */
    picked,
    text: text as RefObject<string>,
    close,
    selected,
    onSelect: setSelected,
    /** Only one comment is written at a time, so nothing else can be picked. */
    options: {
      enableLineSelection: !draft,
      enableGutterUtility: !draft,
      onGutterUtilityClick: begin,
      onLineSelectionEnd: begin,
    },
  }
}

const files = new WeakMap<object, ShownLine[]>()

/** Every line an item shows. */
export function linesOf<T>(item: CodeViewItem<T>): ShownLine[] {
  if (item.type === "diff") return diffLines(item.fileDiff)
  const known = files.get(item.file)
  if (known) return known
  const lines = fileLines(item.file.contents)
  files.set(item.file, lines)
  return lines
}

/** Keeps a comment being written in view, even once its lines changed. */
function placeDraft(
  lines: readonly ShownLine[],
  draft: LineDraft
): Picked | undefined {
  const found = findQuoted(lines, draft)
  if (found || !lines.length) return found
  const nearest = Math.min(draft.index, lines.length - 1)
  return { start: nearest, end: nearest }
}
