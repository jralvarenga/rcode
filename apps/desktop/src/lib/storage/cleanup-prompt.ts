/**
 * What Auto clean up asks an agent. It only looks at first, and nothing is
 * deleted before the person picks what goes. Plain text, since that is how
 * the chat shows it.
 */
export function cleanupPrompt(freeSpace: string | undefined): string {
  return `Help me free up space on this Mac.${freeSpace ? ` It has ${freeSpace} left.` : ""}

First, only look. Find what takes the most space and what I probably don't need, like caches, old downloads, unused builds and leftovers of deleted apps. If Mole (mo) is installed, use its dry runs. Skip anything private, like passwords, messages and mail, and don't use sudo.

Then show me what you found, largest first, with sizes. Say what is safe to delete, what I should decide, and what to leave alone.

Wait for me to choose, and delete only that. Move my own files to the Trash. Mole deletes for good, and its clean also empties the Trash, so tell me before you run it.`
}
