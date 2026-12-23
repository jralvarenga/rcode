import { z } from "zod"

export const changeKinds = [
  "feature",
  "fix",
  "change",
  "refactor",
  "docs",
  "chore",
  "decision",
] as const

const plain = /^[^\r\n<>`]+$/
// Keep in sync with SECRET in graphify/context_map.py.
export const secretPattern =
  /-----BEGIN |\bbearer\s+|\b(?:password|passwd|secret|token|credential|api[ _-]?key|authorization|private[ _-]?key)\s*[:=]|(?<![\w.])\.env\b|\beyJ[\w-]+\.|\b(?:gh[pousr]_|github_pat_|sk-|AKIA|ASIA|xox[baprs]-)\w+|[a-z0-9+/=_-]{28,}|:\/\/[^\s/]+@/i

const sentences = new Intl.Segmenter("en", { granularity: "sentence" })

// Source files and paths, not prose like "Node.js" or "and/or".
// Keep in sync with FILE_LABEL in graphify/context_map.py.
const filename =
  /\b[\w-]+\.(?:[cm]?[jt]sx?|rs|py|json|md|css|s[ac]ss|html|toml|ya?ml|lock|sh|go|swift|kt|java|rb|php|sql|db)\b|[\w.-]+\/[\w.-]+\/[\w.-]+/i

export const changeRecordSchema = z.union([
  z.strictObject({ skip: z.literal(true) }),
  z
    .strictObject({
      kind: z.enum(changeKinds),
      title: z.string().trim().min(1).max(80).regex(plain).refine(safeLabel),
      area: z.string().trim().min(1).max(60).regex(plain).refine(safeLabel),
      summary: z
        .string()
        .trim()
        .min(1)
        .max(800)
        .regex(plain)
        .refine((text) => {
          const count = [...sentences.segment(text)].length
          return count >= 1 && count <= 5
        }),
    })
    .refine(
      (record) =>
        !Object.values(record).some((value) => secretPattern.test(value))
    ),
])

export type ChangeRecord = z.infer<typeof changeRecordSchema>

/** Keeps paths and filenames out of graph labels. */
function safeLabel(value: string): boolean {
  return !filename.test(value)
}

/** Reads the agent's strict JSON reply and discards secret-like output. */
export function parseChangeRecord(text: string): ChangeRecord {
  if (secretPattern.test(text)) return { skip: true }
  // Agents often fence the object or add a line around it.
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  return changeRecordSchema.parse(
    JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text)
  )
}

const secrets = new RegExp(secretPattern.source, "gi")

/** Replaces secret-like spans, keeping the rest of the text as evidence. */
export function redactSecrets(text: string): string {
  return text.replace(secrets, "[redacted]")
}
