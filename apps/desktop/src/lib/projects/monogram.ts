// The letters follow T3 Code's project monogram (MIT). See THIRD_PARTY_NOTICES.
import { type ProjectColor, projectColors } from "@/models/project"

/** Scripts where one character says enough. */
const wideScript =
  /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]/u

/** Two letters that stand for a project: `rcode` is RE, `my-app` is MA. */
export function toMonogram(name: string): string {
  const words = name.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []
  const [first = "", ...rest] = Array.from(words[0] ?? "")
  if (!first) return "PR"
  if (wideScript.test(first)) return first
  const lastWord = words.length > 1 ? Array.from(words.at(-1) ?? "") : []
  const second =
    rest.find((char) => /\p{N}/u.test(char)) ??
    lastWord[0] ??
    rest.at(-1) ??
    first
  // Some letters become two in upper case, like ß.
  return Array.from(`${first}${second}`.toUpperCase()).slice(0, 2).join("")
}

/** Always the same color for a name, and never gray. */
export function pickColor(name: string): ProjectColor {
  let sum = 0
  for (const char of name.trim().toLowerCase()) {
    sum = (sum * 31 + (char.codePointAt(0) ?? 0)) % 9973
  }
  const colors = projectColors.slice(1)
  return colors[sum % colors.length] ?? "blue"
}
