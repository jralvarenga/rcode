import type { TextSegment } from "@/models/message-search"

/** How well a word of the search fits: a whole word, its start or inside one. */
const WHOLE = 3
const START = 2
const INSIDE = 1

/** A text to search in, and how much finding something in it counts. */
export type Field = { text: string | undefined; weight: number }

/**
 * The words of a search, without accents or capitals. Quotes around some keep
 * them together, and one that isn't closed yet doesn't count, as `words` in
 * `search.rs` does for messages.
 */
export function searchWords(query: string): string[] {
  const found = fold(query).text.matchAll(/["“”]([^"“”]+)["“”](?!\S)|\S+/g)
  return [...found]
    .map(([word, phrase]) =>
      (phrase ?? word.replace(/^["“”]+|["“”]+$/g, "")).trim()
    )
    .filter(Boolean)
}

/**
 * How well some fields fit a search, or 0 when a word of it is in none. Each
 * word counts where it fits best.
 */
export function scoreFields(
  fields: readonly Field[],
  words: readonly string[]
): number {
  const texts = fields.map(({ text, weight }) => ({
    text: fold(text ?? "").text,
    weight,
  }))
  let total = 0
  for (const word of words) {
    const best = Math.max(
      ...texts.map(({ text, weight }) => scoreWord(text, word) * weight)
    )
    if (best <= 0) return 0
    total += best
  }
  return total
}

/** Splits a text by what fits the search, to emphasize it. */
export function markWords(
  text: string,
  words: readonly string[]
): TextSegment[] {
  const folded = fold(text)
  const isMarked = new Array<boolean>(text.length).fill(false)
  for (const word of words) {
    let at = folded.text.indexOf(word)
    while (at >= 0) {
      const end = folded.origin[at + word.length] ?? text.length
      isMarked.fill(true, folded.origin[at], end)
      at = folded.text.indexOf(word, at + word.length)
    }
  }
  const segments: TextSegment[] = []
  for (const [index, isMatch] of isMarked.entries()) {
    const last = segments.at(-1)
    if (last?.isMatch === isMatch) last.text += text[index]
    else segments.push({ text: text[index] ?? "", isMatch })
  }
  return segments
}

function scoreWord(text: string, word: string): number {
  let best = 0
  let at = text.indexOf(word)
  while (at >= 0 && best < WHOLE) {
    const isStart = !isLetter(text[at - 1])
    const isEnd = !isLetter(text[at + word.length])
    best = Math.max(best, isStart ? (isEnd ? WHOLE : START) : INSIDE)
    at = text.indexOf(word, at + 1)
  }
  return best
}

function isLetter(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}]/u.test(character)
}

/** A text without accents or capitals, to compare it. */
export function foldText(text: string): string {
  return fold(text).text
}

/** A text without accents or capitals, and where each letter came from. */
function fold(text: string): { text: string; origin: number[] } {
  let folded = ""
  const origin: number[] = []
  let at = 0
  for (const character of text) {
    const plain = character
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
    for (let index = 0; index < plain.length; index++) origin.push(at)
    folded += plain
    at += character.length
  }
  return { text: folded, origin }
}
