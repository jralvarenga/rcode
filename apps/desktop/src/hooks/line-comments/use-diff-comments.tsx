import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { LineCommentCard } from "@/components/line-comments/line-comment-card"
import { LineCommentEditor } from "@/components/line-comments/line-comment-editor"
import type { numberLines } from "@/lib/chat/changes"
import { addLineComment, removeLineComment } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import {
  findQuoted,
  labelLines,
  type Picked,
  quoteLines,
  type ShownLine,
} from "@/lib/line-comments/lines"

/** The chat that gets the comments on an agent's diff, and which diff it is. */
export interface DiffComments {
  chatId: string
  place: `reply:${string}`
}

type DiffLine = ReturnType<typeof numberLines>[number]

/**
 * Lets the lines of a diff in a reply be commented on, as in the Changes view.
 * A press on a line's number or `+` starts, and dragging picks more. Lines go
 * by where they are in the diff, gaps included.
 */
export function useDiffComments(
  target: DiffComments | undefined,
  path: string,
  diff: readonly DiffLine[]
) {
  const waiting = useChatStore(({ drafts }) =>
    target ? drafts[target.chatId]?.lineComments : undefined
  )
  const ref = useRef<HTMLPreElement>(null)
  const [drag, setDrag] = useState<{ from: number; to: number }>()
  const [picked, setPicked] = useState<Picked>()
  const text = useRef("")
  const isDragging = drag !== undefined

  const { lines, places } = useMemo(() => {
    const lines: ShownLine[] = []
    /** Where each line of the diff is among those that aren't gaps. */
    const places: number[] = []
    let part = 0
    for (const { sign, text, number } of diff) {
      places.push(lines.length)
      if (sign === "@") part++
      else {
        const isRemoved = sign === "-"
        const side = isRemoved ? { old: number } : { new: number }
        lines.push({ mark: sign, text, part, ...side })
      }
    }
    return { lines, places }
  }, [diff])

  // The pointer goes over other lines, and can be let go anywhere.
  useEffect(() => {
    if (!isDragging) return
    const extend = ({ clientX, clientY }: PointerEvent) => {
      const row = document
        .elementFromPoint(clientX, clientY)
        ?.closest("[data-line-at]")
      if (!row || !ref.current?.contains(row)) return
      const to = places[Number(row.getAttribute("data-line-at"))]
      if (to === undefined) return
      setDrag((now) => (now && now.to !== to ? { ...now, to } : now))
    }
    const cancel = () => setDrag(undefined)
    window.addEventListener("pointermove", extend)
    window.addEventListener("pointercancel", cancel)
    return () => {
      window.removeEventListener("pointermove", extend)
      window.removeEventListener("pointercancel", cancel)
    }
  }, [isDragging, places])
  useEffect(() => {
    if (!drag) return
    const finish = () => {
      setDrag(undefined)
      text.current = ""
      setPicked(sorted(drag))
    }
    window.addEventListener("pointerup", finish)
    return () => window.removeEventListener("pointerup", finish)
  }, [drag])

  const range = drag ? sorted(drag) : picked
  const written = useMemo(
    () =>
      (waiting ?? []).flatMap((comment) => {
        if (comment.place !== target?.place || comment.path !== path) return []
        const found = findQuoted(lines, comment)
        return found ? [{ comment, end: found.end }] : []
      }),
    [waiting, target?.place, path, lines]
  )

  function add(said: string): void {
    if (!picked || !target) return
    addLineComment(target.chatId, {
      id: crypto.randomUUID(),
      place: target.place,
      path,
      label: labelLines(lines, picked),
      text: said,
      quote: quoteLines(lines, picked),
      language: "diff",
      index: picked.start,
    })
    setPicked(undefined)
  }

  return {
    ref,
    isWriting: Boolean(picked),
    isPicked: (index: number): boolean => {
      const at = places[index]
      return Boolean(
        range && at !== undefined && at >= range.start && at <= range.end
      )
    },
    start: (event: ReactPointerEvent, index: number): void => {
      const at = places[index]
      if (event.button !== 0 || picked || at === undefined) return
      // Dragging would select the text too.
      event.preventDefault()
      setDrag({ from: at, to: at })
    },
    /** Picks one line from the keyboard. */
    pickOne: (index: number): void => {
      const at = places[index]
      if (picked || at === undefined) return
      text.current = ""
      setPicked({ start: at, end: at })
    },
    /** The comments under a line, and the one being written there. */
    under: (index: number): ReactNode => {
      if (!target) return null
      const at = places[index]
      const here = written.filter(({ end }) => end === at)
      const isHere = picked?.end === at
      if (!here.length && !isHere) return null
      return (
        <div className="flex max-w-2xl flex-col gap-2 py-2">
          {here.map(({ comment }) => (
            <LineCommentCard
              key={comment.id}
              note={comment.text ? undefined : "Quoted in your next message"}
              onRemove={() => removeLineComment(target.chatId, comment.id)}
              text={comment.text}
            />
          ))}
          {isHere && picked && (
            <LineCommentEditor
              label={`Comment on ${path} ${labelLines(lines, picked)}`}
              onCancel={() => setPicked(undefined)}
              onSubmit={add}
              other={{ label: "Quote", allowsEmpty: true, onAction: add }}
              submitLabel="Comment"
              text={text}
            />
          )}
        </div>
      )
    },
  }
}

/** Dragging up picks them the other way around. */
function sorted({ from, to }: { from: number; to: number }): Picked {
  return { start: Math.min(from, to), end: Math.max(from, to) }
}
