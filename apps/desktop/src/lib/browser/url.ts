const LOOPBACK =
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[^/:]+\.localhost)$/i

/** `URL.parse`, which the webview of older systems doesn't have. */
function parse(text: string): URL | undefined {
  try {
    return new URL(text)
  } catch {
    return undefined
  }
}

/**
 * Reads an address the way it's typed: a bare host gets https, or http on this
 * computer. Only web pages open in the built-in browser.
 */
export function readAddress(typed: string): string | undefined {
  const text = typed.trim()
  if (!text || /\s/.test(text)) return undefined
  if (text === "about:blank") return text
  // `localhost:3000` reads as a scheme too, but no scheme is followed by a port.
  const hasScheme = /^[a-z][a-z\d+.-]*:(?!\d)/i.test(text)
  if (hasScheme) {
    const url = parse(text)
    return url && /^https?:$/.test(url.protocol) ? url.href : undefined
  }
  const url = parse(`https://${text}`)
  if (!url) return undefined
  const isLocal = LOOPBACK.test(url.hostname)
  const isHost =
    isLocal || url.hostname.includes(".") || url.hostname.startsWith("[")
  if (!isHost) return undefined
  return isLocal ? parse(`http://${text}`)?.href : url.href
}

/** What the address bar opens: an address, or a search for anything else. */
export function addressOrSearch(typed: string): string | undefined {
  const text = typed.trim()
  if (!text) return undefined
  return (
    readAddress(text) ?? `https://duckduckgo.com/?q=${encodeURIComponent(text)}`
  )
}

/** An address as people read it, without its scheme and closing slash. */
export function shortAddress(url: string): string {
  if (url === "about:blank") return ""
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "")
}

/** What a tab is called: its page's title, its address or New tab. */
export function pageName({
  title,
  url,
}: {
  title: string
  url: string
}): string {
  const address = shortAddress(url)
  // Until a page says its title, the browser gives its address instead.
  return title && title !== url && title !== "about:blank"
    ? title
    : address || "New tab"
}
