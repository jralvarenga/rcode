/**
 * rcode in a browser (FR-RM-4): the window's own page, which a server gives to
 * a paired browser. It's imported before everything else, since modules read
 * some of what it sets as they load.
 */
import { z } from "zod"

/** The server marks the page it gives. See `web.rs`. */
export const isWeb =
  globalThis.document?.querySelector?.('meta[name="rcode-web"]') != null

const ticketSchema = z.object({ ticket: z.string(), name: z.string() })
const refusalSchema = z.object({ error: z.string() })

/** The browser isn't paired, or not anymore. The message says why, if known. */
export class SignedOutError extends Error {}

/** Takes the code of a pairing link, as in `/#token=ABCDEFGHJKLM`. */
export function readCode(hash: string): string | undefined {
  return new URLSearchParams(hash.replace(/^#/, "")).get("token") ?? undefined
}

/** What this browser is called in Settings, and what kind of device it is. */
export function describeBrowser(agent: string): {
  label: string
  deviceType: "mobile" | "tablet" | "desktop"
} {
  const find = (names: [RegExp, string][]) =>
    names.find(([pattern]) => pattern.test(agent))?.[1]
  // Each of these also names the ones after it.
  const browser = find([
    [/Edg/, "Edge"],
    [/OPR/, "Opera"],
    [/Firefox|FxiOS/, "Firefox"],
    [/Chrome|CriOS/, "Chrome"],
    [/Safari/, "Safari"],
  ])
  const system = find([
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Android/, "Android"],
    [/Windows/, "Windows"],
    [/Mac/, "macOS"],
    [/Linux/, "Linux"],
  ])
  const isTablet = /iPad/.test(agent) || /Android(?!.*Mobile)/.test(agent)
  const isMobile = /iPhone|Android/.test(agent)
  return {
    label: [browser ?? "Browser", system].filter(Boolean).join(" on "),
    deviceType: isTablet ? "tablet" : isMobile ? "mobile" : "desktop",
  }
}

async function ask(path: string, body?: unknown): Promise<Response> {
  const answer = await fetch(`/rcode/web/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  if (answer.ok) return answer
  const said = refusalSchema.safeParse(await answer.json().catch(() => null))
  const message = said.data?.error ?? "rcode’s server doesn’t answer."
  throw answer.status === 401 ? new SignedOutError(message) : new Error(message)
}

/** Trades a pairing code for a session, which only a cookie holds. */
export async function signIn(code: string): Promise<void> {
  const browser = describeBrowser(navigator.userAgent)
  await ask("sign-in", { code: code.trim(), ...browser })
}

/** The code this page was opened with, until it's used. */
let code: string | undefined

/** Finds the server's socket, signing in first with the link's code. */
export async function findWebServer(): Promise<{
  address: string
  name: string
}> {
  const given = code
  code = undefined
  let refusal: unknown
  if (given) {
    await signIn(given).catch((error: unknown) => {
      refusal = error
    })
  }
  // A link that was used before still opens, when this browser is paired.
  const answer = await ask("ticket").catch((error: unknown) => {
    if (!(error instanceof SignedOutError)) throw error
    // Someone who only opened the address did nothing wrong.
    throw refusal ?? new SignedOutError()
  })
  const { ticket, name } = ticketSchema.parse(await answer.json())
  const { protocol, host } = window.location
  const scheme = protocol === "https:" ? "wss" : "ws"
  return {
    address: `${scheme}://${host}/rcode/host?wsTicket=${encodeURIComponent(ticket)}`,
    name,
  }
}

/** Waits until someone looks at the page. */
export function whenVisible(): Promise<void> {
  if (!document.hidden) return Promise.resolve()
  return new Promise((resolve) => {
    const check = () => {
      if (document.hidden) return
      document.removeEventListener("visibilitychange", check)
      resolve()
    }
    document.addEventListener("visibilitychange", check)
  })
}

/** A random id where there is no `crypto.randomUUID`. */
export function randomId(): ReturnType<Crypto["randomUUID"]> {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  // They say that it's a random one, version 4.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
  const part = (from: number, to: number) => hex.slice(from, to).join("")
  return `${part(0, 4)}-${part(4, 6)}-${part(6, 8)}-${part(8, 10)}-${part(10, 16)}`
}

/** Copies text the old way, which works without HTTPS during a click. */
async function copyText(text: string): Promise<void> {
  const place = document.createElement("span")
  place.textContent = text
  place.style.cssText =
    "position:fixed;opacity:0;white-space:pre;user-select:text;-webkit-user-select:text"
  document.body.append(place)
  const selection = document.getSelection()
  const before = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  selection?.selectAllChildren(place)
  const isCopied = document.execCommand("copy")
  selection?.removeAllRanges()
  if (before) selection?.addRange(before)
  place.remove()
  if (!isCopied) throw new Error("This browser doesn’t let rcode copy.")
}

/** Browsers only offer these over HTTPS, which a local network doesn't have. */
function fillIn(): void {
  if (!("randomUUID" in crypto)) {
    Object.defineProperty(crypto, "randomUUID", { value: randomId })
  }
  if (!navigator.clipboard) {
    const readText = () =>
      Promise.reject(new Error("Paste with the keyboard here instead."))
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: copyText, readText },
    })
  }
}

if (isWeb) {
  // The commands are there, only behind a socket, as for the engine.
  Object.assign(globalThis, { isTauri: true })
  fillIn()
  code = readCode(window.location.hash)
  if (code) {
    // It's a secret until it's used, so it doesn't stay in the address.
    const { pathname, search } = window.location
    window.history.replaceState(window.history.state, "", pathname + search)
  }
}
