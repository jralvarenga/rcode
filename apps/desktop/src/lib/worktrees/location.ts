/** Where worktrees go until another place is chosen. */
export const DEFAULT_LOCATION = "~/.rcode/worktrees"

/** Says why a folder can't hold worktrees, or nothing when it can. */
export function locationError(value: string): string | undefined {
  const path = value.trim()
  if (!path) return undefined
  if (/^(?:\/+|[a-z]:[\\/]*)$/i.test(path)) {
    return "Choose a folder inside your disk, not the disk itself."
  }
  if (!/^(?:\/|~(?:[\\/]|$)|[a-z]:[\\/])/i.test(path)) {
    return "Write the whole path, starting with / or ~/."
  }
  return undefined
}

/** Shows where a repository's worktrees end up. */
export function examplePath(location: string | undefined): string {
  const root = (location?.trim() || DEFAULT_LOCATION).replace(/[\\/]+$/, "")
  return `${root}/my-app/fix-login`
}
