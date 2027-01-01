/**
 * The text that came with pasted files. A browser can give the names of copied
 * files as text too, which nobody wrote.
 */
export function pastedText(
  clipboard: Pick<DataTransfer, "getData">,
  files: readonly Pick<File, "name">[]
): string {
  const text = clipboard.getData("text/plain").trim()
  const names = new Set(files.map(({ name }) => name.trim()))
  const isNames = text.split(/\r?\n|\r/).every((line) => names.has(line.trim()))
  return isNames ? "" : text
}
