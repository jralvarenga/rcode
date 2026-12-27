import { showError } from "@/lib/errors"

/** Whether this system has a share sheet the window can open. */
export const canShare =
  typeof navigator !== "undefined" && typeof navigator.share === "function"

/** Opens the system's share sheet. Closing it isn't an error. */
async function share(data: ShareData): Promise<void> {
  try {
    await navigator.share(data)
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return
    showError(error, "Couldn’t share the reply")
  }
}

export function shareText(text: string): Promise<void> {
  return share({ text })
}

/** Shares a text as a Markdown file, which can be saved or sent. */
export function shareMarkdown(name: string, text: string): Promise<void> {
  // A slash or a colon would read as a folder.
  const safe = name.replace(/[/\\:]+/g, "-").trim() || "Reply"
  const file = new File([text], `${safe}.md`, { type: "text/markdown" })
  return share({ files: [file] })
}
