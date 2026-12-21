export type BranchSegment = {
  start: number
  text: string
  matched: boolean
}

export type BranchFilterResult = {
  branches: string[]
  exactMatch: boolean
}

/** Ranks how closely a branch name matches a lowercase search query. */
function scoreBranch(lower: string, needle: string, tokens: string[]): number {
  if (lower === needle) return 0
  if (lower.startsWith(needle)) return 1
  if (
    lower.includes(`/${needle}`) ||
    lower.includes(`-${needle}`) ||
    lower.includes(`_${needle}`)
  )
    return 2
  if (lower.includes(needle)) return 3
  if (tokens.length > 1 && tokens.every((token) => lower.includes(token)))
    return 4
  return -1
}

/** Filters and ranks branches for fast search across thousands of entries. */
export function filterBranches(
  branches: readonly string[],
  query: string,
  current: string
): BranchFilterResult {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    if (!current || branches[0] === current) {
      return { branches: [...branches], exactMatch: false }
    }
    const rest = branches.filter((name) => name !== current)
    const hasCurrent = rest.length !== branches.length
    return {
      branches: hasCurrent ? [current, ...rest] : [...branches],
      exactMatch: false,
    }
  }

  const tokens = needle.split(/\s+/).filter(Boolean)
  const buckets: [string[], string[], string[], string[], string[]] = [
    [],
    [],
    [],
    [],
    [],
  ]
  let exactMatch = false

  for (const name of branches) {
    const lower = name.toLowerCase()
    const score = scoreBranch(lower, needle, tokens)
    if (score === -1) continue
    if (score === 0) exactMatch = true
    buckets[score]?.push(name)
  }

  return {
    branches: buckets.flat(),
    exactMatch,
  }
}

/** Splits a branch name into plain and highlighted segments for the query. */
export function splitBranchMatch(name: string, query: string): BranchSegment[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [{ start: 0, text: name, matched: false }]

  const lower = name.toLowerCase()
  const direct = lower.indexOf(needle)
  if (direct !== -1) {
    return [
      { start: 0, text: name.slice(0, direct), matched: false },
      {
        start: direct,
        text: name.slice(direct, direct + needle.length),
        matched: true,
      },
      {
        start: direct + needle.length,
        text: name.slice(direct + needle.length),
        matched: false,
      },
    ].filter((segment) => segment.text.length > 0)
  }

  const tokens = needle.split(/\s+/).filter(Boolean)
  if (tokens.length <= 1) return [{ start: 0, text: name, matched: false }]

  const mask = new Array<boolean>(name.length).fill(false)
  for (const token of tokens) {
    const index = lower.indexOf(token)
    if (index === -1) continue
    for (let offset = 0; offset < token.length; offset += 1) {
      mask[index + offset] = true
    }
  }

  const segments: BranchSegment[] = []
  let start = 0
  for (let index = 1; index <= name.length; index += 1) {
    if (index < name.length && mask[index] === mask[start]) continue
    segments.push({
      start,
      text: name.slice(start, index),
      matched: Boolean(mask[start]),
    })
    start = index
  }
  return segments
}

/** Normalizes user input into a safe git-style branch name. */
export function normalizeBranchName(raw: string): string {
  for (const char of raw) {
    const code = char.charCodeAt(0)
    if (code < 32 || code === 127) return ""
  }

  const name = raw
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[~^:?*[\]\\]+/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/\/{2,}/g, "/")
    .replace(/^[/.]+|[/.]+$/g, "")
  if (
    name.startsWith("-") ||
    name === "@" ||
    name === "HEAD" ||
    name.includes("@{") ||
    name
      .split("/")
      .some((part) => part.startsWith(".") || part.endsWith(".lock"))
  ) {
    return ""
  }
  return name
}
