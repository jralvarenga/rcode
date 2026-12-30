import { isTauri } from "@tauri-apps/api/core"
import { FitAddon } from "@xterm/addon-fit"
import { type ISearchOptions, SearchAddon } from "@xterm/addon-search"
import { Unicode11Addon } from "@xterm/addon-unicode11"
import { WebLinksAddon } from "@xterm/addon-web-links"
import { WebglAddon } from "@xterm/addon-webgl"
import { Terminal } from "@xterm/xterm"
import { z } from "zod"

import "@xterm/xterm/css/xterm.css"
import "@/lib/terminal/surface.css"

import { COLORS_ATTRIBUTE } from "@/lib/appearance/apply"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import { openLink } from "@/lib/external"
import { Channel } from "@/lib/host/channel"
import { isMac } from "@/lib/platform"
import { matchShortcut } from "@/lib/shortcuts/store"
import { commandAgent } from "@/lib/terminal/describe"
import { findGroup } from "@/lib/terminal/groups"
import { editingKeys } from "@/lib/terminal/keys"
import { lastListed, refreshSoon } from "@/lib/terminal/queries"
import {
  dropTerminal,
  takeFirstCommand,
  useTerminalStore,
} from "@/lib/terminal/store"
import { readFont, readMarks, readTheme } from "@/lib/terminal/theme"

const FONT_SIZE = 13
const SYMBOLS_FONT = '13px "Symbols Nerd Font Mono"'
const SCROLLBACK = 10_000
/** Dragging an edge settles before the program inside is told to redraw. */
const RESIZE_MS = 60
/** How often what was drawn is reported, so more output can come. */
const REPORT_MS = 16
/** A shell that ends sooner never really started. */
const START_MS = 1500

type Message = ArrayBuffer | { exitCode: number }

/** Where a terminal starts. */
export type Place = { scope: string; folder?: string }

/**
 * One of rcode's terminals as it's drawn. It lives outside React, so its
 * output goes on while its drawer is hidden, and it moves between the drawer
 * and a tab of its own without starting over.
 */
class Surface {
  readonly terminal: Terminal
  readonly search = new SearchAddon()
  /** Moves between the places that show it. */
  readonly element = document.createElement("div")
  private readonly fit = new FitAddon()
  private webgl: WebglAddon | undefined
  private observer: ResizeObserver | undefined
  private started: Promise<void> | undefined
  private isReplaying = true
  private isGone = false
  private written = ""
  private isWriting = false
  private drawn = 0
  private report: ReturnType<typeof setTimeout> | undefined
  private resize: ReturnType<typeof setTimeout> | undefined
  private readonly id: string
  private readonly place: Place

  constructor(id: string, place: Place) {
    this.id = id
    this.place = place
    this.element.className = "size-full"
    this.terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      cursorInactiveStyle: "outline",
      cursorStyle: "bar",
      cursorWidth: 2,
      fontFamily: readFont(),
      fontSize: FONT_SIZE,
      lineHeight: 1.2,
      linkHandler: {
        activate: (_event, uri) => this.follow(uri),
        hover: (_event, uri) => this.nameLink(uri),
        leave: () => this.nameLink(),
      },
      macOptionClickForcesSelection: true,
      // Colors programs pick for the other theme stay readable.
      minimumContrastRatio: 4.5,
      overviewRuler: { width: 10 },
      scrollback: SCROLLBACK,
      theme: readTheme(),
    })
    this.terminal.loadAddon(this.fit)
    this.terminal.loadAddon(this.search)
    this.terminal.loadAddon(new Unicode11Addon())
    this.terminal.unicode.activeVersion = "11"
    this.terminal.loadAddon(
      new WebLinksAddon((_event, uri) => this.follow(uri), {
        hover: (_event, uri) => this.nameLink(uri),
        leave: () => this.nameLink(),
      })
    )
    this.terminal.attachCustomKeyEventHandler((event) => this.onKey(event))
    this.terminal.onData((data) => {
      // Old questions in what is replayed were answered back then.
      if (!this.isReplaying) this.type(data)
    })
    this.terminal.onResize(() => this.sendSize())
  }

  /** Shows it in a container until the returned function is called. */
  attach(container: HTMLElement): () => void {
    container.append(this.element)
    // It measures its characters on the page, so it opens there.
    if (!this.terminal.element) this.terminal.open(this.element)
    this.drawFast()
    this.fit.fit()
    this.start()
    // Hiding it gave its size up, which another device may have now.
    this.sendSize()

    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (this.element.parentElement === container) this.fit.fit()
      })
    })
    observer.observe(container)
    this.observer?.disconnect()
    this.observer = observer
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      // Another place may show it already.
      if (this.element.parentElement !== container) return
      this.webgl?.dispose()
      this.webgl = undefined
      this.element.remove()
      this.giveUpSize()
    }
  }

  /** Types text, in order: one piece goes at a time and the rest waits. */
  type(data: string): void {
    this.written += data
    if (data.includes("\r") || data.includes("\x03")) refreshSoon()
    if (!this.isWriting) void this.flush()
  }

  clear(): void {
    this.terminal.clearSelection()
    this.terminal.clear()
    // The prompt, or the program in front, draws itself again.
    this.type("\x0c")
  }

  find(query: string, by: 1 | -1, isTyping = false): void {
    const options: ISearchOptions = {
      decorations: readMarks(),
      incremental: isTyping,
    }
    if (by > 0) this.search.findNext(query, options)
    else this.search.findPrevious(query, options)
  }

  dispose(): void {
    this.isGone = true
    clearTimeout(this.report)
    clearTimeout(this.resize)
    this.observer?.disconnect()
    this.element.remove()
    this.terminal.dispose()
  }

  /** The graphics card draws it, or the page when that doesn't work. */
  private drawFast(): void {
    if (this.webgl) return
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => {
        webgl.dispose()
        if (this.webgl === webgl) this.webgl = undefined
      })
      this.terminal.loadAddon(webgl)
      this.webgl = webgl
    } catch (error) {
      console.warn("Drawing the terminal without WebGL.", error)
    }
  }

  private start(): void {
    if (this.started || !isTauri()) return
    const since = Date.now()
    const onEvent = new Channel<Message>()
    onEvent.onmessage = (message) => {
      if (this.isGone) return
      if (!(message instanceof ArrayBuffer)) {
        // After everything it wrote is drawn.
        this.terminal.write("", () => this.end(message.exitCode, since))
        return
      }
      const size = message.byteLength
      const isReplay = this.isReplaying
      this.terminal.write(new Uint8Array(message), () => {
        if (isReplay) this.isReplaying = false
        this.countDrawn(size)
      })
    }
    this.started = callDesktop(
      "open_terminal",
      {
        id: this.id,
        scope: this.place.scope,
        folder: this.place.folder ?? null,
        command: takeFirstCommand(this.id) ?? null,
        cols: this.terminal.cols,
        rows: this.terminal.rows,
        onEvent,
      },
      z.null()
    ).then(
      () => refreshSoon(),
      (error: unknown) => {
        showError(error, "Couldn’t open a terminal")
        dropTerminal(this.id)
      }
    )
  }

  private end(exitCode: number, since: number): void {
    if (exitCode !== 0 && Date.now() - since < START_MS) {
      showError(
        `Your shell ended right away with code ${exitCode}.`,
        "Couldn’t open a terminal"
      )
    }
    // It's called while the terminal still draws.
    setTimeout(() => dropTerminal(this.id))
  }

  private async flush(): Promise<void> {
    this.isWriting = true
    try {
      await this.started
      while (this.written && !this.isGone) {
        const data = this.written
        this.written = ""
        await callDesktop("write_terminal", { id: this.id, data }, z.null())
      }
    } catch (error) {
      this.written = ""
      // One that ended says so by itself.
      if (!this.isGone) showError(error, "Couldn’t type in the terminal")
    } finally {
      this.isWriting = false
    }
  }

  private countDrawn(bytes: number): void {
    this.drawn += bytes
    if (this.report !== undefined || this.isGone) return
    this.report = setTimeout(() => {
      const args = { id: this.id, bytes: this.drawn }
      this.report = undefined
      this.drawn = 0
      callDesktop("read_terminal", args, z.null()).catch(() => undefined)
    }, REPORT_MS)
  }

  private sendSize(): void {
    clearTimeout(this.resize)
    this.resize = setTimeout(() => {
      const { cols, rows } = this.terminal
      this.started
        ?.then(() =>
          callDesktop("resize_terminal", { id: this.id, cols, rows }, z.null())
        )
        .catch(() => undefined)
    }, RESIZE_MS)
  }

  /** While it's hidden, a device that shows it too decides how big it is. */
  private giveUpSize(): void {
    clearTimeout(this.resize)
    this.started
      ?.then(() => {
        if (this.isGone || this.element.isConnected) return undefined
        return callDesktop("hide_terminal", { id: this.id }, z.null())
      })
      .catch(() => undefined)
  }

  private follow(uri: string): void {
    // Selecting part of a link isn't a click on it.
    if (!this.terminal.hasSelection() && /^https?:\/\//i.test(uri)) {
      openLink(uri)
    }
  }

  /** Shows where a link goes, since its text can say something else. */
  private nameLink(uri = ""): void {
    this.element.title = uri
  }

  /** Returns whether xterm should read the key. */
  private onKey(event: KeyboardEvent): boolean {
    const { key, metaKey, ctrlKey, shiftKey } = event
    // The page's own: tabs go around with ⌃Tab.
    if (matchShortcut(event, ["tabs.next", "tabs.previous"])) return false
    const isFullScreen = this.terminal.buffer.active.type === "alternate"
    const isNewLine =
      key === "Enter" &&
      shiftKey &&
      !metaKey &&
      !ctrlKey &&
      // Agents take this for a new line, where Enter would send the message.
      commandAgent(lastListed(this.id)?.command ?? null) !== undefined
    const text = isNewLine ? "\x1b\r" : editingKeys(event, isMac, isFullScreen)
    if (text !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      if (event.type === "keydown") this.type(text)
      return false
    }
    if (!isMac && ctrlKey && shiftKey) {
      if (key === "C" && event.type === "keydown") {
        event.preventDefault()
        void copySelection(this.id)
      }
      return key !== "C" && key !== "V"
    }
    // With ⌘ it's a shortcut, never something to type.
    return !(isMac && metaKey) || key === "a"
  }
}

const surfaces = new Map<string, Surface>()

/** Shows a terminal in a container, starting it the first time. */
export function attachTerminal(
  id: string,
  place: Place,
  container: HTMLElement
): () => void {
  let surface = surfaces.get(id)
  if (!surface) {
    surface = new Surface(id, place)
    surfaces.set(id, surface)
    loadSymbols()
  }
  return surface.attach(container)
}

export function getSurface(id: string): Surface | undefined {
  return surfaces.get(id)
}

export async function copySelection(id: string): Promise<void> {
  const text = surfaces.get(id)?.terminal.getSelection()
  if (!text) return
  await navigator.clipboard
    .writeText(text)
    .catch((error: unknown) => showError(error, "Couldn’t copy"))
}

export async function pasteInto(id: string): Promise<void> {
  try {
    const text = await navigator.clipboard.readText()
    const terminal = surfaces.get(id)?.terminal
    // The program decides how a paste of several lines is read.
    if (text) terminal?.paste(text)
    terminal?.focus()
  } catch (error) {
    showError(error, "Couldn’t paste")
  }
}

let isLoadingSymbols = false

/** Prompts draw icons with a font the page only loads when asked. */
function loadSymbols(): void {
  if (isLoadingSymbols) return
  isLoadingSymbols = true
  document.fonts.load(SYMBOLS_FONT, "\ue0b0").then(
    () => {
      for (const { terminal } of surfaces.values()) {
        terminal.clearTextureAtlas()
        terminal.refresh(0, terminal.rows - 1)
      }
    },
    (error: unknown) => console.warn("Couldn't load the symbols font.", error)
  )
}

new MutationObserver(() => {
  const theme = readTheme()
  for (const { terminal } of surfaces.values()) terminal.options.theme = theme
}).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["class", COLORS_ATTRIBUTE],
})

// A closed terminal has nothing left to draw.
useTerminalStore.subscribe((state, previous) => {
  if (state.groups === previous.groups) return
  for (const [id, surface] of surfaces) {
    if (findGroup(state, id)) continue
    surfaces.delete(id)
    surface.dispose()
  }
})
