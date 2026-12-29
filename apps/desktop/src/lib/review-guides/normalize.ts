// Adapted from T3 Code (MIT). See THIRD_PARTY_NOTICES.
import { type FileDiffMetadata, parsePatchFiles } from "@pierre/diffs"

import {
  diffLines,
  quoteLines,
  type ShownLine,
} from "@/lib/line-comments/lines"
import type {
  GuideAnswer,
  GuideExcerpt,
  GuideNote,
  GuideStop,
} from "@/models/review-guide"

/** An excerpt is a few lines that carry an idea, never a whole file. */
export const MAX_EXCERPT_LINES = 25
const MAX_STOPS = 12
const MAX_NOTES = 3
const MAX_QUESTIONS = 2

/** The files a pull request changes, as its diff has them, in its order. */
export type GuideChange = {
  files: ReadonlyMap<string, FileDiffMetadata>
}

type Side = GuideExcerpt["side"]
type Range = { start: number; end: number }

/** Reads a pull request's whole diff. */
export function readChange(diff: string): GuideChange {
  const files = parsePatchFiles(diff).flatMap(({ files }) => files)
  return { files: new Map(files.map((file) => [file.name, file])) }
}

/** Whether a line is on a side, so it has a number there. */
function isOn(line: ShownLine, side: Side): boolean {
  return side === "new" ? line.mark !== "-" : line.mark !== "+"
}

function numberOf(line: ShownLine, side: Side): number | undefined {
  return side === "new" ? line.new : line.old
}

/** Each hunk's first and last line on one side, by its part. */
function hunkRanges(file: FileDiffMetadata, side: Side): Map<number, Range> {
  const ranges = new Map<number, Range>()
  for (const line of diffLines(file)) {
    const number = numberOf(line, side)
    if (!isOn(line, side) || number === undefined) continue
    const known = ranges.get(line.part)
    ranges.set(line.part, {
      start: Math.min(known?.start ?? number, number),
      end: Math.max(known?.end ?? number, number),
    })
  }
  return ranges
}

type Placed = Omit<GuideExcerpt, "patch">

/** Cuts an excerpt to the hunks it overlaps, one excerpt per hunk. */
function clamp(excerpt: Placed, file: FileDiffMetadata): Placed[] {
  const start = Math.min(excerpt.start, excerpt.end)
  const end = Math.max(excerpt.start, excerpt.end)
  return [...hunkRanges(file, excerpt.side).values()]
    .filter((hunk) => hunk.start <= end && start <= hunk.end)
    .map((hunk, index) => ({
      ...excerpt,
      caption: index === 0 ? excerpt.caption : "",
      start: Math.max(start, hunk.start),
      end: Math.min(end, hunk.end),
    }))
}

/** Joins excerpts that touch, and cuts each to the most lines one may have. */
function merge(excerpts: readonly Placed[]): Placed[] {
  let merged: Placed[] = []
  for (const excerpt of excerpts) {
    const touches = (other: Placed) =>
      other.path === excerpt.path &&
      other.side === excerpt.side &&
      other.start <= excerpt.end + 1 &&
      excerpt.start <= other.end + 1
    // One excerpt can bridge several earlier ones, so all go into the first.
    const group = merged.filter(touches)
    const [first] = group
    if (!first) {
      merged.push(excerpt)
      continue
    }
    const combined = {
      ...first,
      start: Math.min(excerpt.start, ...group.map(({ start }) => start)),
      end: Math.max(excerpt.end, ...group.map(({ end }) => end)),
      caption: group.find(({ caption }) => caption)?.caption ?? excerpt.caption,
    }
    merged = merged.flatMap((other) =>
      other === first ? [combined] : touches(other) ? [] : [other]
    )
  }
  return merged.map((excerpt) => ({
    ...excerpt,
    end: Math.min(excerpt.end, excerpt.start + MAX_EXCERPT_LINES - 1),
  }))
}

/**
 * The excerpt's lines as a patch of their own, with the lines of the other
 * side that sit between them. Their numbers stay the file's.
 */
export function excerptPatch(
  file: FileDiffMetadata,
  { side, start, end }: Pick<GuideExcerpt, "side" | "start" | "end">
): string | undefined {
  const lines = diffLines(file)
  const inside = (line: ShownLine) => {
    const number = numberOf(line, side)
    return (
      isOn(line, side) &&
      number !== undefined &&
      number >= start &&
      number <= end
    )
  }
  const first = lines.findIndex(inside)
  const last = lines.findLastIndex(inside)
  if (first < 0) return undefined
  const previous = file.prevName ?? file.name
  return [
    `diff --git a/${previous} b/${file.name}`,
    `--- a/${previous}`,
    `+++ b/${file.name}`,
    quoteLines(lines, { start: first, end: last }),
  ].join("\n")
}

const filled = (text: string) => text.trim() !== ""

/**
 * Keeps what the diff confirms of an agent's tour: excerpts inside its hunks,
 * notes on their lines and files it changes. Every changed file ends up in one
 * stop, and the ones the tour left out go in a last one.
 */
export function normalizeGuide(
  answer: GuideAnswer,
  change: GuideChange
): GuideStop[] {
  const shaped = answer.stops
    .filter((stop) => filled(stop.title))
    .slice(0, MAX_STOPS)
    .map((stop): GuideStop => {
      const excerpts = merge(
        stop.excerpts.flatMap((excerpt) => {
          const file = change.files.get(excerpt.path)
          return file ? clamp(excerpt, file) : []
        })
      ).flatMap((excerpt): GuideExcerpt[] => {
        const file = change.files.get(excerpt.path)
        const patch = file && excerptPatch(file, excerpt)
        return patch
          ? [{ ...excerpt, caption: excerpt.caption.trim(), patch }]
          : []
      })
      const notes = stop.notes.flatMap((note): GuideNote[] => {
        const on = excerpts.find(
          ({ path, start, end }) =>
            path === note.path && start <= note.line && note.line <= end
        )
        return on && filled(note.title)
          ? [
              {
                path: note.path,
                line: note.line,
                side: on.side,
                title: note.title.trim(),
                body: note.body.trim(),
              },
            ]
          : []
      })
      const attention =
        stop.attention && filled(stop.attention.note)
          ? { kind: stop.attention.kind, note: stop.attention.note.trim() }
          : null
      return {
        title: stop.title.trim(),
        summary: stop.summary.trim(),
        attention,
        excerpts,
        files: stop.files
          .filter(({ path }) => change.files.has(path))
          .map(({ path, note }) =>
            filled(note) ? { path, note: note.trim() } : { path }
          ),
        notes: notes.slice(0, MAX_NOTES),
        questions: stop.questions
          .filter(filled)
          .map((question) => question.trim())
          .slice(0, MAX_QUESTIONS),
      }
    })

  // A file is in the files of one stop at most, and of none once it's shown.
  const placed = new Set(
    shaped.flatMap(({ excerpts }) => excerpts.map(({ path }) => path))
  )
  const stops = shaped.map((stop) => {
    const files = new Map<string, GuideStop["files"][number]>()
    for (const file of stop.files) {
      const kept = files.get(file.path)
      if (kept) {
        // A repeat keeps the first one's place, but can give it its note.
        if (kept.note === undefined && file.note !== undefined) {
          files.set(file.path, file)
        }
      } else if (!placed.has(file.path)) {
        placed.add(file.path)
        files.set(file.path, file)
      }
    }
    return { ...stop, files: [...files.values()] }
  })
  const unplaced = [...change.files.keys()].filter((path) => !placed.has(path))
  if (unplaced.length) {
    stops.push({
      title: "Other files",
      summary: "Changed files the tour doesn’t otherwise cover.",
      attention: null,
      excerpts: [],
      files: unplaced.map((path) => ({ path })),
      notes: [],
      questions: [],
    })
  }
  return stops
}
