export type ConnectionTone = "ready" | "attention" | "busy" | "error" | "off"

/** A CLI's connection in a word or two, with the tone to show it in. */
export type ConnectionSummary = {
  tone: ConnectionTone
  label: string
}

/** The summary of a CLI that rcode couldn't check. */
export const unreadableSummary: ConnectionSummary = {
  tone: "error",
  label: "Not checked",
}
