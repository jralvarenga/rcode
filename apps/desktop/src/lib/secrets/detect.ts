// Adapted from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.), its pasted
// secret detection in packages/client-runtime/src/secretRequest.ts.

/** A key's shape, by its documented prefix and length. */
type KeyShape = {
  name: string
  /** Group 1 is the prefix, and group 2, when there is one, the random part. */
  pattern: RegExp
  /** The random part's alphabet, checked so names and slugs don't match. */
  body: "alnum" | "letters" | null
}

// Whole-token matches on documented prefixes and lengths only: a false
// positive interrupts an ordinary paste, so an unlisted shape is left alone.
const KEY_SHAPES: readonly KeyShape[] = [
  {
    name: "OPENROUTER_API_KEY",
    pattern: /^(sk-or-v1-)[0-9a-f]{64}$/,
    body: null,
  },
  {
    name: "ANTHROPIC_API_KEY",
    pattern: /^(sk-ant-(?:api03|admin01)-)([A-Za-z0-9_-]{93})AA$/,
    body: "alnum",
  },
  {
    name: "CLAUDE_CODE_OAUTH_TOKEN",
    pattern: /^(sk-ant-oat01-)[A-Za-z0-9_-]{80,120}$/,
    body: "alnum",
  },
  {
    name: "OPENAI_API_KEY",
    pattern:
      /^(sk-(?:proj|svcacct|admin)-)(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})T3BlbkFJ(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})$/,
    body: "alnum",
  },
  {
    name: "OPENAI_API_KEY",
    pattern: /^(sk-)[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/,
    body: "alnum",
  },
  {
    name: "GITHUB_TOKEN",
    pattern: /^(gh[pousr]_)[A-Za-z0-9]{36}$/,
    body: "alnum",
  },
  {
    name: "GITHUB_TOKEN",
    pattern: /^(github_pat_)[A-Za-z0-9]{22}_[A-Za-z0-9]{59}$/,
    body: "alnum",
  },
  {
    name: "GOOGLE_API_KEY",
    pattern: /^(AIza)[0-9A-Za-z_-]{35}$/,
    body: "alnum",
  },
  { name: "GROQ_API_KEY", pattern: /^(gsk_)[A-Za-z0-9]{52}$/, body: "alnum" },
  { name: "XAI_API_KEY", pattern: /^(xai-)[A-Za-z0-9]{80}$/, body: "alnum" },
  { name: "HF_TOKEN", pattern: /^(hf_)[A-Za-z]{34}$/, body: "letters" },
  {
    name: "PERPLEXITY_API_KEY",
    pattern: /^(pplx-)[A-Za-z0-9]{48}$/,
    body: "alnum",
  },
  {
    name: "REPLICATE_API_TOKEN",
    pattern: /^(r8_)[A-Za-z0-9]{37}$/,
    body: "alnum",
  },
  {
    name: "STRIPE_SECRET_KEY",
    pattern: /^((?:sk|rk)_(?:live|test)_)[A-Za-z0-9]{24,247}$/,
    body: "alnum",
  },
  { name: "NPM_TOKEN", pattern: /^(npm_)[A-Za-z0-9]{36}$/, body: "alnum" },
  {
    name: "LINEAR_API_KEY",
    pattern: /^(lin_api_)[A-Za-z0-9]{40}$/,
    body: "alnum",
  },
  {
    name: "SENDGRID_API_KEY",
    pattern: /^(SG\.)[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/,
    body: "alnum",
  },
  {
    name: "SLACK_TOKEN",
    pattern: /^(xox[bp]-)\d{6,}-\d{6,}(?:-\d{6,})?-[A-Za-z0-9]{24,64}$/,
    body: null,
  },
]

// Build tools ship variables with these prefixes to the browser, so a
// NAME=value line using one holds a value its owner already publishes.
const PUBLIC_PREFIXES = [
  "NEXT_PUBLIC_",
  "NUXT_PUBLIC_",
  "EXPO_PUBLIC_",
  "PUBLIC_",
  "VITE_",
  "REACT_APP_",
  "VUE_APP_",
  "GATSBY_",
  "STORYBOOK_",
]

const ASSIGNMENT =
  /^(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]{0,63})[ \t]*=[ \t]*(["']?)([^\s"'#]+)\2(?:[ \t]*#.*)?$/

/** A key that was pasted. */
export type DetectedSecret = {
  /** The key alone, without a `NAME=` the paste carried. */
  value: string
  /** The paste's own name, or one guessed from the key's shape. */
  name: string
}

/**
 * Whether a key's random part looks random: both cases with two capitals in
 * a row, and a digit when its alphabet has them. Names and slugs almost never.
 */
function looksRandom(body: string, alphabet: "alnum" | "letters"): boolean {
  return (
    /[a-z]/.test(body) &&
    /[A-Z]{2}/.test(body) &&
    (alphabet === "letters" || /\d/.test(body))
  )
}

/** The name of the key a value is shaped like, if any. */
function matchKey(value: string): string | null {
  for (const shape of KEY_SHAPES) {
    const match = shape.pattern.exec(value)
    if (!match) continue
    const prefix = match[1] ?? ""
    const body = match[2] ?? value.slice(prefix.length)
    if (shape.body && !looksRandom(body, shape.body)) return null
    return shape.name
  }
  return null
}

/**
 * The key when the whole of `text` is one known API key, or one `NAME=value`
 * line of it.
 */
export function detectSecret(text: string): DetectedSecret | null {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > 512) return null
  const assignment = ASSIGNMENT.exec(trimmed)
  const assigned = assignment?.[1]?.toUpperCase()
  if (assigned && PUBLIC_PREFIXES.some((prefix) => assigned.startsWith(prefix)))
    return null
  const value = assignment?.[3] ?? trimmed
  const name = matchKey(value)
  if (!name) return null
  return { value, name: assignment?.[1] ?? name }
}

/** What a paste becomes once its keys are taken out. */
export type DetectedPaste = {
  secrets: (DetectedSecret & { line: string })[]
  /** The rest of the paste, empty when it was only keys. */
  text: string
}

/**
 * Takes the lines that are keys out of a paste, keeping each one's line to
 * paste it as it is after all. `null` when there are none.
 */
export function detectSecrets(text: string): DetectedPaste | null {
  const secrets: DetectedPaste["secrets"] = []
  const rest = text.replace(
    /([^\r\n]*)(\r\n?|\n|$)/g,
    (whole, line: string) => {
      const secret = detectSecret(line)
      if (!secret) return whole
      secrets.push({ ...secret, line })
      return ""
    }
  )
  if (!secrets.length) return null
  return { secrets, text: rest.trim() ? rest : "" }
}

/** Why a name can't be a key's, or `null` when it can. */
export function nameProblem(
  name: string,
  taken: readonly string[]
): "invalid" | "taken" | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || detectSecret(name)) {
    return "invalid"
  }
  return taken.includes(name) ? "taken" : null
}

/** `name`, or `name_2`, `name_3`… within the 64 characters a name has. */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  let candidate = name
  for (let index = 2; taken.has(candidate); index += 1) {
    const suffix = `_${index}`
    candidate = name.slice(0, 64 - suffix.length) + suffix
  }
  return candidate
}

/** What a message says in place of a key, which is all the agent needs. */
export function secretReference(name: string, file: string): string {
  return `${name} (saved in \`${file}\`; read it inside commands and never print it)`
}

const REFERENCE =
  /\b([A-Za-z_][A-Za-z0-9_]{0,63}) \(saved in `([^`\r\n]+[\\/]secrets[\\/][0-9a-f]{32})`; read it inside commands and never print it\)/g

/** A key's reference in a message, and where it is. */
export type FoundReference = {
  name: string
  file: string
  start: number
  end: number
}

/** The references to keys a message has, to show them as chips. */
export function findSecretReferences(text: string): FoundReference[] {
  if (!text.includes("never print it)")) return []
  return Array.from(text.matchAll(REFERENCE), (match) => ({
    name: match[1] ?? "",
    file: match[2] ?? "",
    start: match.index,
    end: match.index + match[0].length,
  }))
}
