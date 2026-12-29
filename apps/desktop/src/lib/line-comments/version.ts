/** A number for what an item of a code view shows, so it's drawn again only when that changes. */
export function versionOf(...shown: (string | number | boolean)[]): number {
  // FNV-1a, since the view compares numbers.
  let hash = 0x811c9dc5
  for (const character of shown.join("\u0000")) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 0x01000193)
  }
  return hash >>> 0
}
