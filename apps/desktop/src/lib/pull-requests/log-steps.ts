type LogTone = "error" | "warning" | "quiet" | "heading"

export type LogLine = { text: string; tone?: LogTone }

/** A step of a CI job, with what it printed. */
export type LogStep = {
  /** Missing for what comes before the first step rcode has. */
  title?: string
  lines: LogLine[]
  hasFailed: boolean
}

const MARKER = /^##\[(\w+)\]/
const FAILED = /^\s*(\(fail\)|✗|✘|×|FAIL\b|error\b|\w*Error:)/
const PASSED = /^\s*(\(pass\)|✓|✔|PASS\b)/

/** A line without GitHub's marker, and how it reads. */
function readLine(raw: string): LogLine {
  const marker = MARKER.exec(raw)?.[1]
  const text = marker ? raw.slice(marker.length + 4) : raw
  if (marker === "error") return { text, tone: "error" }
  if (marker === "warning") return { text, tone: "warning" }
  if (marker === "group") return { text, tone: "heading" }
  if (marker) return { text, tone: "quiet" }
  if (FAILED.test(text)) return { text, tone: "error" }
  if (PASSED.test(text)) return { text, tone: "quiet" }
  return { text }
}

/** Drops the blank lines around what a step printed. */
function trimLines(lines: LogLine[]): LogLine[] {
  const isFilled = ({ text }: LogLine) => text.trim() !== ""
  const first = lines.findIndex(isFilled)
  return first < 0 ? [] : lines.slice(first, lines.findLastIndex(isFilled) + 1)
}

/**
 * Splits a GitHub Actions log into its steps. A step starts at its `Run` group,
 * and what it prints comes after that group ends. Only GitHub's own error
 * marker makes a step a failed one, since a test can print anything.
 */
export function readLogSteps(log: string): LogStep[] {
  let current: LogStep = { lines: [], hasFailed: false }
  const steps = [current]
  for (const raw of log.split("\n")) {
    if (raw.startsWith("##[endgroup]")) continue
    const title = /^##\[group\]Run (.+)/.exec(raw)?.[1]
    if (title || raw === "Post job cleanup.") {
      current = { title: title ?? "Clean up", lines: [], hasFailed: false }
      steps.push(current)
      continue
    }
    if (raw.startsWith("##[error]")) current.hasFailed = true
    current.lines.push(readLine(raw))
  }
  return steps
    .map((step) => ({ ...step, lines: trimLines(step.lines) }))
    .filter(({ title, lines }) => title || lines.length)
}
