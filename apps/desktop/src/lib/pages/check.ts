import { toDocument } from "@/lib/pages/document"
import { fitHeight, type PageMessage, readMessage } from "@/lib/pages/messages"

/** The width a page has in a chat, and the least it gets. */
const WIDTH = 648
const NARROW_WIDTH = 360
const LOAD_TIMEOUT = 10_000
/** Until a window shows it, which fits it to its content. */
const UNSEEN_HEIGHT = 400

export type CheckedPage = {
  height: number
  /** What the page says, for agents that can't see it. */
  text: string
  /** What isn't right with it, for the agent that wrote it. */
  notes: string[]
}

type Measured = Extract<PageMessage, { type: "measured" }>

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Loads a page out of sight before anyone sees it. Throws when it's broken,
 * with what its agent needs to fix it. T3 Code does it in a headless browser.
 */
export async function checkPage(html: string): Promise<CheckedPage> {
  if (typeof document === "undefined") return readPage(html)
  const frame = document.createElement("iframe")
  frame.setAttribute("sandbox", "allow-scripts")
  frame.referrerPolicy = "no-referrer"
  frame.inert = true
  frame.ariaHidden = "true"
  frame.style.cssText = `position:fixed;top:0;left:-10000px;border:0;width:${WIDTH}px;height:400px`
  const problems: Extract<PageMessage, { type: "problem" }>[] = []
  const answers = new Map<number, (measured: Measured) => void>()
  let setReady: (isReady: boolean) => void = () => undefined
  const ready = new Promise<boolean>((resolve) => {
    setReady = resolve
  })
  const onMessage = ({ source, origin, data }: MessageEvent) => {
    if (origin !== "null" || source !== frame.contentWindow) return
    const message = readMessage(data)
    if (message?.type === "ready") setReady(true)
    if (message?.type === "problem") {
      if (problems.length < 20) problems.push(message)
    }
    if (message?.type === "measured") answers.get(message.id)?.(message)
  }
  let asked = 0
  const measureAt = async (width: number, height: number) => {
    frame.style.width = `${width}px`
    frame.style.height = `${height}px`
    await delay(50)
    const id = ++asked
    const answer = new Promise<Measured>((resolve) => answers.set(id, resolve))
    frame.contentWindow?.postMessage(
      { from: "rcode", type: "measure", id },
      "*"
    )
    const measured = await Promise.race([answer, delay(2000)])
    if (!measured) throw new Error("The page stopped responding.")
    return measured
  }

  window.addEventListener("message", onMessage)
  const timer = setTimeout(() => setReady(false), LOAD_TIMEOUT)
  try {
    frame.srcdoc = toDocument(html)
    document.body.append(frame)
    if (!(await ready)) {
      throw new Error("The page didn't finish loading within 10 seconds.")
    }
    // What it draws right after loading counts too.
    await delay(200)
    const page = await measureAt(WIDTH, 400)
    const taller = await measureAt(WIDTH, 1200)
    const narrow = await measureAt(NARROW_WIDTH, 400)
    const errors = problems.filter(({ kind }) => kind === "error")
    if (errors.length) {
      throw new Error(
        `The page wasn't shown, because its scripts failed:\n${listOnce(problems.map(({ text }) => text))}\nFix them and call html_render again. Use inline assets and avoid storage and native dialogs.`
      )
    }
    if (taller.height > page.height + 2) {
      throw new Error(
        "The page wasn't shown, because its height follows its frame's, which fits the page. Don't use vh units or height: 100% on html, body or what fills them. Use fixed pixel heights, or let the content set it."
      )
    }
    const blocked = problems.filter(({ kind }) => kind === "blocked")
    const logged = problems.filter(({ kind }) => kind === "console")
    return {
      height: fitHeight(page.height),
      text: page.text,
      notes: [
        blocked.length &&
          `The frame blocked these resources:\n${listOnce(blocked.map(({ text }) => text))}`,
        logged.length &&
          `It logged errors:\n${listOnce(logged.map(({ text }) => text))}`,
        narrow.overflow > 1 &&
          `At ${NARROW_WIDTH}px wide its content is cut off by ${narrow.overflow}px. Let it wrap, or scroll wide parts in their own box.`,
        !page.text && page.height < 40 && "It looks empty.",
      ].filter((note) => typeof note === "string"),
    }
  } finally {
    clearTimeout(timer)
    window.removeEventListener("message", onMessage)
    frame.remove()
  }
}

/** What can be said of a page while no window is open to load it. */
function readPage(html: string): CheckedPage {
  const text = html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return {
    height: UNSEEN_HEIGHT,
    text,
    notes: [
      "No window of rcode is open, so its scripts and layout weren't checked.",
    ],
  }
}

function listOnce(lines: string[]): string {
  return [...new Set(lines)].map((line) => `- ${line}`).join("\n")
}
