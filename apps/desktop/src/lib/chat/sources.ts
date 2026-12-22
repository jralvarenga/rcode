import type { ReplyPart } from "@/models/chat"

export type Source = {
  url: string
  /** Missing when the reply only gives its address. */
  title?: string
}

const address = String.raw`https?:\/\/(?:[^\s()<>\[\]]|\([^\s()]*\))+`
const linkPattern = new RegExp(
  String.raw`\[([^\]\n]*)\]\(<?(${address})>?[^)\n]*\)|(${address})`,
  "gi"
)
const codePattern = /(```|~~~)[\s\S]*?(?:\1|$)|(`+)[^`][\s\S]*?\2/g

/** Names the site of a web address, or returns nothing when it isn't one. */
export function siteName(url: string): string | undefined {
  if (!/^https?:/i.test(url)) return undefined
  return URL.parse(url)?.hostname.replace(/^www\./, "") || undefined
}

/**
 * Tells a link that only points at its source, such as `[1]` or a bare
 * address, from words of the sentence that happen to be a link.
 */
export function isCitation(text: string, url: string): boolean {
  const label = text.trim().replace(/^\[(.*)\]$/, "$1")
  const site = siteName(url)
  if (!site) return false
  return (
    /^(?:\d{1,3}|sources?|ref(?:erence)?|link|)$/i.test(label) ||
    /^https?:\/\//i.test(label) ||
    label.replace(/^www\./, "").toLowerCase() === site
  )
}

/**
 * Lists the pages behind a reply that used the web: the ones the agent opened
 * and the ones it links to. Other replies already show their links in place.
 */
export function listSources(parts: readonly ReplyPart[]): Source[] {
  const visits = parts.flatMap((part) =>
    part.type === "tool" &&
    part.tool.kind === "web" &&
    part.tool.status === "done"
      ? [part.tool.subject.trim()]
      : []
  )
  if (!visits.length) return []
  const sources = new Map<string, Source>()
  function add(url: string, text: string): void {
    if (!siteName(url)) return
    const key = url.replace(/#.*$/, "").replace(/\/$/, "")
    const title = isCitation(text, url)
      ? undefined
      : text.replace(/[*_`]/g, "").trim()
    const known = sources.get(key)
    if (!known) sources.set(key, { url, title })
    else if (!known.title) known.title = title
  }
  for (const url of visits) add(url, "")
  for (const part of parts) {
    if (part.type !== "text") continue
    const text = part.text.replace(codePattern, " ")
    for (const [, label = "", linked, bare] of text.matchAll(linkPattern)) {
      const url = linked ?? bare?.replace(/[.,;:!?'"*_]+$/, "")
      if (url) add(url, label)
    }
  }
  return [...sources.values()]
}

/** A page without a title goes by its address, without what every one has. */
export function describeSource({ url, title }: Source): string {
  if (title) return title
  const path = URL.parse(url)?.pathname.replace(/\/$/, "") ?? ""
  return `${siteName(url) ?? url}${path}`
}

/**
 * Reads the path and the line of a link to a file, such as `src/a.ts:12` or
 * `/w/a.ts#L12`. Returns nothing for any other link.
 */
export function parseFileLink(
  href: string
): { path: string; line?: number } | undefined {
  let link = href
  try {
    link = decodeURIComponent(href)
  } catch {
    // A name can have a percent sign of its own.
  }
  link = link.replace(/^file:\/\//i, "")
  // A drive letter looks like a scheme too, but those are longer.
  if (/^(?:[a-z][a-z\d+.-]+:(?!\d)|\/\/|[#?])/i.test(link)) return undefined
  const [, path, colon, anchor] =
    /^(.+?)(?::(\d+)(?:[:-]\d+)*|#L(\d+).*)?$/.exec(link) ?? []
  if (!path) return undefined
  const line = colon ?? anchor
  return { path, line: line ? Number(line) : undefined }
}

/**
 * Reads inline code that could name a file, such as `a.ts:12`. Whether there
 * is such a file still has to be checked: `Node.js` looks like one too.
 */
export function parseFileMention(
  code: string
): { path: string; line?: number } | undefined {
  if (code.length > 300 || /[\s*<>|"'`=;,]/.test(code)) return undefined
  const file = parseFileLink(code)
  if (!file || /[\\/]$/.test(file.path)) return undefined
  // Few files have neither an extension nor a folder.
  const isLikely = /[./\\]|^(?:\w+file|LICENSE)$/.test(file.path)
  return isLikely && /\w/.test(file.path) ? file : undefined
}
