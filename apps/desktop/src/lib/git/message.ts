type MessageText = { title: string; body: string }

/** A commit message from its first line and what follows it. */
export function joinMessage({ title, body }: MessageText): string {
  return [title.trim(), body.trim()].filter(Boolean).join("\n\n")
}

/** The first line of a commit message, and what follows it. */
export function splitMessage(message: string): MessageText {
  const [title = "", ...rest] = message.trim().split("\n")
  return { title: title.trim(), body: rest.join("\n").trim() }
}

/** A file's name and the folder it's in: `src/`, `cart.ts`. */
export function splitPath(path: string): { folder: string; name: string } {
  const at = path.lastIndexOf("/") + 1
  return { folder: path.slice(0, at), name: path.slice(at) }
}
