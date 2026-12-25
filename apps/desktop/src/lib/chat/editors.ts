/** An app a folder opens in: an editor, the file manager or the terminal. */
export type FolderApp = { id: string; name: string }

/**
 * The app folders open in: the chosen one while it's installed, or the first.
 * Rust lists the editors with the preferred ones first.
 */
export function defaultApp(
  apps: FolderApp[],
  chosen: string | undefined
): FolderApp | undefined {
  return apps.find(({ id }) => id === chosen) ?? apps[0]
}
