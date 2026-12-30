import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { chromium, type Locator, type Page } from "playwright-core"

/**
 * Records the films of the features from the demo, one per theme, with a still
 * of each, and the stills that have no film. It needs Chrome, ffmpeg, and the
 * landing page running.
 *
 *   bun run record [film or still…]
 *
 * `CHROME` points to another Chromium, and `DEMO` to another address.
 */
const DEMO = process.env.DEMO ?? "http://localhost:4321/demo/index.html"
const ASSETS = join(import.meta.dirname, "../src/assets/app")
const WINDOW = { width: 860, height: 640 }
const SCALE = 2

interface Stage {
  page: Page
  /** Sets the demo's agents to work, which wait for it until then. */
  play: () => Promise<void>
  /** Moves the pointer there and clicks, slow enough to follow. */
  click: (target: Locator) => Promise<void>
  wait: (seconds: number) => Promise<void>
  /** Takes what is on screen now as the still. */
  keepStill: () => void
}

interface Film {
  /** What it shows of the window, in CSS pixels. */
  clip: { x: number; y: number; width: number; height: number }
  /** Goes to where the film starts, before it's recorded. */
  prepare: (stage: Stage) => Promise<void>
  act: (stage: Stage) => Promise<void>
}

const CHAT = { x: 92, y: 48, width: 680, height: 560 }

const openChat = async ({ page }: Stage, name: RegExp): Promise<void> => {
  await page.getByRole("link", { name }).first().click()
  await page.getByRole("button", { name: "Hide sidebar" }).first().click()
  await page.mouse.move(420, 20)
}

const films: Record<string, Film> = {
  tasks: {
    clip: CHAT,
    prepare: (stage) => openChat(stage, /Checkout takes/),
    act: async ({ page, play, wait, keepStill }) => {
      await wait(0.4)
      await play()
      await wait(6)
      keepStill()
      await page.getByText("Want me to start?").waitFor()
      await wait(4)
    },
  },
  permission: {
    clip: CHAT,
    prepare: (stage) => openChat(stage, /Move orders/),
    act: async ({ page, play, click, wait, keepStill }) => {
      await wait(0.4)
      await play()
      const deny = page.getByRole("button", { name: /^Deny/ }).first()
      await deny.waitFor()
      await wait(2.4)
      keepStill()
      await click(deny)
      await page.getByText(/yours to delete/).waitFor()
      await wait(3.5)
    },
  },
  worktrees: {
    clip: { x: 52, y: 156, width: 758, height: 378 },
    prepare: async (stage) => {
      const { page, play, wait } = stage
      await play()
      await page.getByRole("link", { name: "Projects" }).first().click()
      await page.getByRole("main").getByText("tuna-shop").first().click()
      await page.getByRole("button", { name: "Hide sidebar" }).first().click()
      await page.mouse.move(700, 480)
      await wait(1)
    },
    act: async ({ page, click, wait, keepStill }) => {
      const open = (name: string) =>
        click(page.getByRole("main").getByText(name, { exact: true }).first())
      await wait(1)
      await open("free-shipping")
      await wait(2.2)
      await open("orders-postgres")
      await wait(1.8)
      keepStill()
      await wait(0.6)
      await open("dark-emails")
      await wait(2.4)
    },
  },
}

interface Still {
  /** The window's size, in CSS pixels. */
  window: { width: number; height: number }
  /** Goes to what the still shows, and says where it is. */
  prepare: (page: Page) => Promise<Locator>
  /** What to leave out on the right, such as the window's rounded corner. */
  trimRight?: number
}

const stills: Record<string, Still> = {
  remote: {
    window: { width: 1040, height: 600 },
    prepare: async (page) => {
      await page
        .getByRole("button", { name: /^Settings/ })
        .first()
        .click()
      const dialog = page.getByRole("dialog")
      await dialog.getByText("Remote access", { exact: true }).first().click()
      const devices = dialog.locator("h3", { hasText: "Paired devices" })
      await devices.waitFor()
      // Shows the paired devices and T3 Connect, under the close button.
      await devices.evaluate((heading) => {
        let pane = heading.parentElement
        while (pane && pane.scrollHeight <= pane.clientHeight) {
          pane = pane.parentElement
        }
        if (!pane) return
        const { top } = heading.getBoundingClientRect()
        pane.scrollTop += top - pane.getBoundingClientRect().top - 20
        pane.dataset.still = ""
      })
      await page.mouse.move(0, 0)
      return dialog.locator("[data-still]")
    },
    trimRight: 22,
  },
}

const run = promisify(execFile)

/** Runs in the page: holds the agents until `play`, and draws a pointer. */
function setTheStage(): void {
  const Observer = window.IntersectionObserver
  window.IntersectionObserver = class extends Observer {
    readonly #callback: IntersectionObserverCallback
    constructor(
      callback: IntersectionObserverCallback,
      options?: IntersectionObserverInit
    ) {
      super(callback, options)
      this.#callback = callback
    }
    override observe(target: Element): void {
      if (target !== document.body) {
        super.observe(target)
        return
      }
      const entry = { isIntersecting: true } as IntersectionObserverEntry
      Object.assign(window, { play: () => this.#callback([entry], this) })
    }
  }

  addEventListener("DOMContentLoaded", () => {
    const pointer = document.createElement("div")
    pointer.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2v15l4-3.6 2.6 6 2.7-1.2-2.6-5.8H15z" fill="black" stroke="white" stroke-width="1.4" stroke-linejoin="round"/></svg>'
    pointer.style.cssText =
      "position:fixed;top:-2px;left:-3px;z-index:9999;pointer-events:none"
    document.body.append(pointer)
    addEventListener(
      "pointermove",
      ({ clientX, clientY }) => {
        pointer.style.transform = `translate(${clientX}px, ${clientY}px)`
      },
      true
    )
  })
}

/** Opens the browser the way every recording needs it. */
function launch(window: { width: number; height: number }) {
  return chromium.launch({
    ...(process.env.CHROME
      ? { executablePath: process.env.CHROME }
      : { channel: "chrome" }),
    args: [
      // A scale the page is told about would leave the frames at half size.
      `--force-device-scale-factor=${SCALE}`,
      `--window-size=${window.width},${window.height}`,
    ],
  })
}

/** Takes a still of the demo that has no film. */
async function takeStill(name: string, theme: "light" | "dark"): Promise<void> {
  const still = stills[name]
  if (!still) throw new Error(`There is no still called ${name}.`)
  const browser = await launch(still.window)
  try {
    const page = await browser.newPage({ viewport: null, colorScheme: theme })
    await page.goto(DEMO)
    await page.waitForTimeout(1500)
    const shown = await still.prepare(page)
    await page.waitForTimeout(800)
    const box = await shown.boundingBox()
    if (!box) throw new Error("What the still shows isn't on screen.")
    const clip = { ...box, width: box.width - (still.trimRight ?? 0) }
    await page.screenshot({ clip, path: join(ASSETS, `${name}-${theme}.png`) })
    console.log(`${name}, ${theme}: still`)
  } finally {
    await browser.close()
  }
}

async function record(name: string, theme: "light" | "dark"): Promise<void> {
  const film = films[name]
  if (!film) throw new Error(`There is no film called ${name}.`)
  const frames = await mkdtemp(join(tmpdir(), "rcode-film-"))
  const browser = await launch(WINDOW)
  try {
    const page = await browser.newPage({ viewport: null, colorScheme: theme })
    await page.addInitScript(setTheStage)

    let at = { x: 420, y: 20 }
    let stillAt = 0
    const stage: Stage = {
      page,
      play: () => page.evaluate("play()"),
      wait: (seconds) => page.waitForTimeout(seconds * 1000),
      keepStill: () => {
        stillAt = Date.now() / 1000
      },
      click: async (target) => {
        const box = await target.boundingBox()
        if (!box) throw new Error("What the film clicks isn't on screen.")
        const to = {
          x: box.x + Math.min(box.width / 2, 60),
          y: box.y + box.height / 2,
        }
        const steps = 36
        for (let step = 1; step <= steps; step += 1) {
          const eased = (1 - Math.cos((Math.PI * step) / steps)) / 2
          await page.mouse.move(
            at.x + (to.x - at.x) * eased,
            at.y + (to.y - at.y) * eased
          )
          await page.waitForTimeout(12)
        }
        at = to
        await page.waitForTimeout(250)
        await page.mouse.click(to.x, to.y)
      },
    }

    await page.goto(DEMO)
    await page.waitForFunction("window.play")
    await page.waitForTimeout(500)
    await film.prepare(stage)
    await page.waitForTimeout(800)

    const shots: { file: string; at: number }[] = []
    const writes: Promise<void>[] = []
    const session = await page.context().newCDPSession(page)
    session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const file = join(frames, `${shots.length}.jpg`)
      shots.push({ file, at: metadata.timestamp ?? Date.now() / 1000 })
      writes.push(writeFile(file, Buffer.from(data, "base64")))
      void session.send("Page.screencastFrameAck", { sessionId })
    })
    await session.send("Page.startScreencast", { format: "jpeg", quality: 95 })
    await film.act(stage)
    const end = Date.now() / 1000
    await session.send("Page.stopScreencast")
    await Promise.all(writes)

    // Frames only come when something changes, so each lasts until the next.
    const list = shots.map(
      (shot, index) =>
        `file '${shot.file}'\nduration ${((shots[index + 1]?.at ?? end) - shot.at).toFixed(4)}`
    )
    const last = shots.at(-1)
    if (!last) throw new Error("Nothing was recorded.")
    const concat = join(frames, "frames.txt")
    await writeFile(concat, `${list.join("\n")}\nfile '${last.file}'\n`)

    const { x, y, width, height } = film.clip
    const crop = `crop=${[width, height, x, y].map((size) => size * SCALE).join(":")}`
    const still = shots.findLast((shot) => shot.at <= stillAt) ?? last
    const quiet = ["-v", "error", "-y"]
    await Promise.all([
      run("ffmpeg", [
        ...quiet,
        ...["-f", "concat", "-safe", "0", "-i", concat],
        // Without its colors named, a player guesses, and black turns blacker.
        ...[
          "-vf",
          `${crop},fps=30,scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`,
        ],
        ...["-colorspace", "bt709", "-color_primaries", "bt709"],
        ...["-color_trc", "bt709", "-color_range", "tv"],
        ...["-c:v", "libx264", "-preset", "veryslow", "-crf", "23"],
        ...["-movflags", "+faststart", "-an"],
        join(ASSETS, `${name}-${theme}.mp4`),
      ]),
      run("ffmpeg", [
        ...quiet,
        ...["-i", still.file, "-vf", crop],
        join(ASSETS, `${name}-${theme}.png`),
      ]),
    ])
    console.log(`${name}, ${theme}: ${shots.length} frames`)
  } finally {
    await browser.close()
    await rm(frames, { recursive: true, force: true })
  }
}

const asked = process.argv.slice(2)
const names =
  asked.length > 0 ? asked : [...Object.keys(films), ...Object.keys(stills)]
await Promise.all(
  names.flatMap((name) => {
    const take = name in stills ? takeStill : record
    return [take(name, "light"), take(name, "dark")]
  })
)
