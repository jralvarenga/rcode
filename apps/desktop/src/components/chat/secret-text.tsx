import { KeyRound } from "lucide-react"

import { findSecretReferences } from "@/lib/secrets/detect"

interface Props {
  text: string
}

/**
 * A sent message's text, with each key it carries shown as a small chip of
 * its name in place of the path the agent reads.
 */
export function SecretText({ text }: Props) {
  const found = findSecretReferences(text)
  if (!found.length) return text
  const pieces = []
  let at = 0
  for (const { name, file, start, end } of found) {
    if (start > at) pieces.push(text.slice(at, start))
    pieces.push(
      <span
        className="inline-flex items-center gap-1 rounded-md bg-background px-1.5 align-middle font-mono text-xs ring-1 ring-border"
        key={start}
        title={`Saved privately in ${file}`}
      >
        <KeyRound aria-hidden="true" className="size-3 text-warning" />
        {name}
      </span>
    )
    at = end
  }
  if (at < text.length) pieces.push(text.slice(at))
  return pieces
}
