const MAX_LENGTH = 40

/**
 * Names a worktree's branch after its chat, like `rcode/fix-the-login`. Whole
 * words are kept, and a title without any gets a random name.
 */
export function branchName(title: string, prefix: string): string {
  const words = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  let name = ""
  for (const word of words) {
    const next = name ? `${name}-${word}` : word
    if (next.length > MAX_LENGTH) break
    name = next
  }
  name ||= words[0]?.slice(0, MAX_LENGTH) || crypto.randomUUID().slice(0, 8)
  return `${prefix.trim()}${name}`
}
