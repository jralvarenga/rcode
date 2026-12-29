/**
 * The chat an address shows, if it's one: a link to it from a chat window
 * goes to that chat's own window when it has one.
 */
export function chatOfPath(pathname: string): string | undefined {
  const match = /^\/chats\/([^/]+)\/?$/.exec(pathname)
  if (!match?.[1]) return undefined
  try {
    return decodeURIComponent(match[1])
  } catch {
    return undefined
  }
}
