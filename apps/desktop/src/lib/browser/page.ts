import {
  editingCommands,
  type Key,
  type Modifier,
  modifierBits,
} from "@/lib/browser/keys"
import {
  type AxNode,
  type FrameNodes,
  writeOutline,
} from "@/lib/browser/outline"
import {
  BINDING,
  blockedReason,
  chooseOptions,
  describePoint,
  fillPicker,
  findMatches,
  type PointedElement,
  selectContent,
  viewScript,
  WORLD,
} from "@/lib/browser/scripts"
import { Turns } from "@/lib/browser/turns"
import type { Size } from "@/lib/browser/viewport"

/** Sends a command of the DevTools protocol and returns its result. */
export type Call = <Result = unknown>(
  method: string,
  params?: Record<string, unknown>,
  session?: string
) => Promise<Result>

export type BrowserEvent = {
  method: string
  params?: Record<string, unknown>
  sessionId?: string
}

export type Dialog = {
  type: "alert" | "confirm" | "prompt" | "beforeunload"
  message: string
  defaultValue: string
}

export type Rect = { x: number; y: number } & Size
export type Point = { x: number; y: number }
export type MouseButton = "left" | "middle" | "right"

/** A native menu the page wants open, drawn by rcode. */
export type SelectMenu = {
  rect: Rect
  options: { label: string; isDisabled: boolean }[]
  selected: number
}

/** What a page tells the tab that shows it. */
export type PageState = {
  url: string
  title: string
  isLoading: boolean
  /** Why it couldn't be opened, if it couldn't. */
  failure: string | undefined
  dialog: Dialog | undefined
  /** The file picker the page opened, waiting for files. */
  chooser: { isMultiple: boolean; node: number } | undefined
  menu: SelectMenu | undefined
  cursor: string
  canGoBack: boolean
  canGoForward: boolean
  icon: string | undefined
}

type LogEntry = { level: string; text: string; at: string }
type NetworkEntry = {
  url: string
  method: string
  status: number | null
  error?: string
  at: string
}

export type Target =
  { locator: string } | { selector: string } | { x: number; y: number }

const MAX_LOG = 50
const MAX_VALUE = 64 * 1024
const STEP_MS = 80
const DEFAULT_PATIENCE = 15_000

type RemoteObject = {
  type?: string
  subtype?: string
  objectId?: string
  value?: unknown
  description?: string
  unserializableValue?: string
}
type Evaluated = {
  result: RemoteObject
  exceptionDetails?: { text?: string; exception?: RemoteObject }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const now = () => new Date().toISOString()
const clip = (text: string, length = 1000) =>
  text.length > length ? `${text.slice(0, length)}…` : text

/** Throws once `promise` takes too long. What it waits for goes on. */
async function within<T>(
  promise: Promise<T>,
  ms: number,
  message: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(message)), Math.max(0, ms))
  })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

type PageHooks = {
  onChange: (state: PageState) => void
  /** Where the agent's pointer goes, and whether it clicks there. */
  onPointer?: (point: Point, isClick: boolean) => void
}

/** What the events carry. Each has only the fields of its own method. */
type EventParams = {
  args: RemoteObject[]
  backendNodeId?: number
  canceled?: boolean
  data: unknown
  defaultPrompt?: string
  entry: { level: string; text: string; url?: string }
  errorText?: string
  exceptionDetails: { text: string; exception?: RemoteObject }
  frame: { id: string; parentId?: string; url: string; unreachableUrl?: string }
  frameId: string
  message: string
  mode: string
  name: string
  payload: string
  request: { url: string; method: string }
  requestId: string
  response: { status: number }
  type: string
  url: string
}

/** One page of the browser, and what a person and an agent do in it. */
/** How sharp pages are drawn, whatever the screen, like the browser itself. */
export const RENDER_SCALE = 2

export class BrowserPage {
  state: PageState = {
    url: "about:blank",
    title: "",
    isLoading: false,
    failure: undefined,
    dialog: undefined,
    chooser: undefined,
    menu: undefined,
    cursor: "default",
    canGoBack: false,
    canGoForward: false,
    icon: undefined,
  }
  /** Nothing until it's resized for the first time. */
  size: Size = { width: 0, height: 0 }
  readonly log: LogEntry[] = []
  readonly network: NetworkEntry[] = []

  private requests = new Map<string, { url: string; method: string }>()
  private drag: { data: unknown; isOver: boolean } | undefined
  /** What its agent asked for, one thing at a time. */
  readonly turns = new Turns()
  private isGone = false
  /** Why the last page couldn't load, said right before its error page. */
  private documentError: string | undefined

  private readonly send: Call
  readonly target: string
  readonly session: string
  private readonly hooks: PageHooks

  constructor(
    send: Call,
    target: string,
    session: string,
    hooks: PageHooks,
    /** Where it's about to go, so its tab says so while it opens. */
    url = "about:blank"
  ) {
    this.send = send
    this.target = target
    this.session = session
    this.hooks = hooks
    this.state = { ...this.state, url }
  }

  private call<Result = unknown>(
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<Result> {
    return this.send<Result>(method, params, this.session)
  }

  private change(change: Partial<PageState>): void {
    if (this.isGone) return
    this.state = { ...this.state, ...change }
    this.hooks.onChange(this.state)
  }

  /** Gets the page ready before it opens anything. */
  async start(): Promise<void> {
    await Promise.all([
      this.call("Page.enable"),
      this.call("Runtime.enable"),
      this.call("Log.enable"),
      this.call("Network.enable"),
      this.call("DOM.enable"),
      // It never has the focus of a real window, and pages look at that.
      this.call("Emulation.setFocusEmulationEnabled", { enabled: true }),
      this.call("Page.setInterceptFileChooserDialog", { enabled: true }),
      this.call("Input.setInterceptDrags", { enabled: true }),
      this.call("Runtime.addBinding", {
        name: BINDING,
        executionContextName: WORLD,
      }),
      this.call("Page.addScriptToEvaluateOnNewDocument", {
        source: `(${viewScript})()`,
        worldName: WORLD,
        runImmediately: true,
      }),
    ])
  }

  /** Follows what happens in the page. */
  receive({ method, params = {} }: BrowserEvent): void {
    const event = params as EventParams
    switch (method) {
      case "Page.frameNavigated": {
        const { id, parentId, url, unreachableUrl } = event.frame
        if (parentId || id !== this.target) return
        this.drag = undefined
        this.requests.clear()
        this.change({
          url: unreachableUrl ?? url,
          failure: unreachableUrl
            ? (this.state.failure ?? this.documentError ?? "net::ERR_FAILED")
            : undefined,
          title: "",
          chooser: undefined,
          menu: undefined,
          icon: undefined,
        })
        void this.readHistory()
        return
      }
      case "Page.navigatedWithinDocument":
        if (event.frameId !== this.target) return
        this.change({ url: event.url })
        void this.readHistory()
        return
      case "Page.frameStartedLoading":
        if (event.frameId === this.target) this.change({ isLoading: true })
        return
      case "Page.frameStoppedLoading":
        if (event.frameId !== this.target) return
        this.change({ isLoading: false })
        void this.readHistory()
        void this.readIcon()
        return
      case "Page.javascriptDialogOpening":
        this.change({
          dialog: {
            type: event.type as Dialog["type"],
            message: clip(event.message),
            defaultValue: event.defaultPrompt ?? "",
          },
        })
        return
      case "Page.javascriptDialogClosed":
        this.change({ dialog: undefined })
        return
      case "Page.fileChooserOpened":
        if (event.backendNodeId === undefined) return
        this.change({
          chooser: {
            isMultiple: event.mode === "selectMultiple",
            node: event.backendNodeId,
          },
        })
        return
      case "Input.dragIntercepted":
        this.drag = { data: event.data, isOver: false }
        return
      case "Runtime.bindingCalled":
        if (event.name === BINDING) this.hear(event.payload)
        return
      case "Runtime.consoleAPICalled":
        this.note(
          event.type,
          event.args
            .map(
              ({ value, description, unserializableValue }) =>
                description ??
                unserializableValue ??
                (typeof value === "string" ? value : JSON.stringify(value))
            )
            .join(" ")
        )
        return
      case "Runtime.exceptionThrown": {
        const { text, exception } = event.exceptionDetails
        this.note("error", exception?.description ?? text)
        return
      }
      case "Log.entryAdded": {
        const { level, text, url } = event.entry
        this.note(level, url ? `${text} (${url})` : text)
        return
      }
      case "Network.requestWillBeSent": {
        const { url, method } = event.request
        // A page left open for hours asks for a lot.
        if (this.requests.size > 500) this.requests.clear()
        this.requests.set(event.requestId, { url: clip(url, 500), method })
        return
      }
      case "Network.responseReceived": {
        const { status } = event.response
        const request = this.requests.get(event.requestId)
        this.requests.delete(event.requestId)
        if (request && status >= 400) this.noteRequest({ ...request, status })
        return
      }
      case "Network.loadingFailed": {
        const request = this.requests.get(event.requestId)
        this.requests.delete(event.requestId)
        if (!request || event.canceled) return
        if (event.type === "Document") this.documentError = event.errorText
        this.noteRequest({ ...request, status: null, error: event.errorText })
        return
      }
    }
  }

  /** Ends everything that waits for it. */
  end(): void {
    this.isGone = true
  }

  private hear(payload: string): void {
    // Only rcode's own script can call it, from a world of its own.
    const message = JSON.parse(payload) as
      | { kind: "cursor"; cursor: string }
      | { kind: "title"; title: string }
      | ({ kind: "select" } & SelectMenu)
    if (message.kind === "cursor") {
      this.change({ cursor: message.cursor })
    } else if (message.kind === "title") {
      this.change({ title: message.title })
    } else {
      const { rect, options, selected } = message
      this.change({ menu: { rect, options, selected } })
    }
  }

  private note(level: string, text: string): void {
    this.log.push({ level, text: clip(text), at: now() })
    if (this.log.length > MAX_LOG) this.log.shift()
  }

  private noteRequest(entry: Omit<NetworkEntry, "at">): void {
    this.network.push({ ...entry, at: now() })
    if (this.network.length > MAX_LOG) this.network.shift()
  }

  /** Takes the address of a page that opened before anyone listened. */
  setAddress(url: string): void {
    this.change({ url })
  }

  /** Refreshes state after another window takes over this live session. */
  async syncDocument(): Promise<void> {
    const document = await this.evaluate(
      "({ url: location.href, title: document.title })"
    )
    if (
      document &&
      typeof document === "object" &&
      "url" in document &&
      "title" in document &&
      typeof document.url === "string" &&
      typeof document.title === "string"
    ) {
      this.change({ url: document.url, title: document.title })
    }
    await Promise.all([this.readHistory(), this.readIcon()])
  }

  private async readHistory(): Promise<void> {
    const history = await this.call<{
      currentIndex: number
      entries: unknown[]
    }>("Page.getNavigationHistory").catch(() => undefined)
    if (!history) return
    this.change({
      canGoBack: history.currentIndex > 0,
      canGoForward: history.currentIndex < history.entries.length - 1,
    })
  }

  private async readIcon(): Promise<void> {
    if (!/^https?:/.test(this.state.url)) return
    const url = this.state.url
    // Read by the page, so its icon comes with its own cookies and rcode's
    // window never asks a site for anything.
    const icon = await this.evaluate(`(async () => {
      const links = [...document.querySelectorAll('link[rel~="icon"]')]
      const link = links.find((one) => one.type === "image/svg+xml") ?? links.at(-1)
      const answer = await fetch(link?.href ?? "/favicon.ico")
      const image = await answer.blob()
      if (!answer.ok || !image.type.startsWith("image/") || image.size > 60000) return
      return await new Promise((done) => {
        const reader = new FileReader()
        reader.onload = () => done(reader.result)
        reader.readAsDataURL(image)
      })
    })()`).catch(() => undefined)
    if (
      url === this.state.url &&
      typeof icon === "string" &&
      icon.startsWith("data:image/")
    ) {
      this.change({ icon })
    }
  }

  async navigate(
    url: string,
    readiness: "load" | "domContentLoaded" | "none" = "load",
    patience = DEFAULT_PATIENCE
  ): Promise<void> {
    const deadline = Date.now() + patience
    // A new tab shows where it's going from the start.
    const isNew = this.state.url === "about:blank"
    this.change({
      failure: undefined,
      isLoading: true,
      url: isNew ? url : this.state.url,
    })
    const { errorText, loaderId } = await this.untilDialog(
      within(
        this.call<{ errorText?: string; loaderId?: string }>("Page.navigate", {
          url,
        }),
        patience,
        `${url} took too long to answer.`
      )
    )
    // A download, or a page that went on to another one, isn't a failure.
    if (errorText && errorText !== "net::ERR_ABORTED") {
      this.change({ failure: errorText, isLoading: false, url })
      throw new Error(`${url} couldn't be opened: ${errorText}.`)
    }
    if (!loaderId) this.change({ isLoading: false })
    if (readiness !== "none") {
      await this.untilReady(readiness, deadline - Date.now())
    }
  }

  private async untilReady(
    readiness: "load" | "domContentLoaded",
    patience: number
  ): Promise<void> {
    const deadline = Date.now() + patience
    while (!this.isGone && !this.state.dialog) {
      const state = await this.evaluate("document.readyState").catch(
        // The page is being replaced by the next one.
        () => "loading"
      )
      if (state === "complete") return
      if (state === "interactive" && readiness === "domContentLoaded") return
      if (Date.now() > deadline) {
        throw new Error(
          "The page is still loading. Use it as it is, or wait for what you need with preview_wait_for."
        )
      }
      await wait(STEP_MS)
    }
  }

  /** Waits for a page that was just asked for some other way. */
  async settle(
    readiness: "load" | "domContentLoaded" | "none",
    patience: number
  ): Promise<void> {
    if (readiness === "none") return
    await wait(STEP_MS)
    await this.untilReady(readiness, patience)
  }

  async reload(): Promise<void> {
    await this.call("Page.reload")
  }

  async stop(): Promise<void> {
    await this.call("Page.stopLoading")
  }

  /** Goes back or forward. */
  async go(by: -1 | 1): Promise<void> {
    const { currentIndex, entries } = await this.call<{
      currentIndex: number
      entries: { id: number }[]
    }>("Page.getNavigationHistory")
    const entry = entries[currentIndex + by]
    if (entry) {
      await this.call("Page.navigateToHistoryEntry", { entryId: entry.id })
    }
  }

  async resize(size: Size): Promise<void> {
    this.size = size
    await this.call("Emulation.setDeviceMetricsOverride", {
      ...size,
      deviceScaleFactor: RENDER_SCALE,
      // A phone's own zoom would move every place in the page.
      mobile: false,
    })
  }

  async setColorScheme(scheme: "system" | "light" | "dark"): Promise<void> {
    await this.call("Emulation.setEmulatedMedia", {
      features: [
        {
          name: "prefers-color-scheme",
          value: scheme === "system" ? "" : scheme,
        },
      ],
    })
  }

  async answerDialog(accept: boolean, promptText?: string): Promise<void> {
    if (!this.state.dialog) throw new Error("No dialog is open in this tab.")
    await this.call("Page.handleJavaScriptDialog", { accept, promptText })
    this.change({ dialog: undefined })
  }

  /** Waits for `promise`, unless a dialog opens, which stops the page. */
  private async untilDialog<T>(promise: Promise<T>): Promise<T> {
    let isDone = false
    const watched = promise.finally(() => {
      isDone = true
    })
    // It's left behind when a dialog wins, and then it can fail alone.
    watched.catch(() => undefined)
    const dialog = async (): Promise<never> => {
      while (!isDone) {
        await wait(STEP_MS)
        if (this.isGone) throw new Error("This tab was closed.")
        const { dialog } = this.state
        if (dialog) {
          throw new Error(
            `The page opened a dialog (${dialog.type}): ${JSON.stringify(dialog.message)}. Answer it with preview_dialog.`
          )
        }
      }
      return await new Promise<never>(() => undefined)
    }
    return await Promise.race([watched, dialog()])
  }

  /** Runs an expression in the page and returns its value. */
  async evaluate(expression: string, awaitPromise = true): Promise<unknown> {
    const answer = await this.call<Evaluated>("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
      replMode: false,
    })
    return this.read(answer)
  }

  private read({ result, exceptionDetails }: Evaluated): unknown {
    if (exceptionDetails) {
      const { exception, text } = exceptionDetails
      const message =
        exception?.description?.split("\n    at ")[0] ??
        (typeof exception?.value === "string" ? exception.value : text)
      throw new Error(
        (message ?? "The page's script failed.").replace(/^Error: /, "")
      )
    }
    return result.value ?? result.unserializableValue ?? null
  }

  /** Runs an agent's expression, within what it can read back. */
  async run(
    expression: string,
    awaitPromise: boolean,
    patience = DEFAULT_PATIENCE
  ): Promise<unknown> {
    const value = await this.untilDialog(
      within(
        this.evaluate(expression, awaitPromise),
        patience,
        "The expression took too long."
      )
    )
    if ((JSON.stringify(value)?.length ?? 0) > MAX_VALUE) {
      throw new Error("The value is over 64 KB. Return less of it.")
    }
    return value
  }

  /** Calls one of the scripts on an element. */
  private async callOn<Result>(
    objectId: string,
    script: (this: never, ...args: never[]) => Result,
    args: unknown[] = []
  ): Promise<Result> {
    const answer = await this.call<Evaluated>("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: script.toString(),
      arguments: args.map((value) => ({ value })),
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    })
    return this.read(answer) as Result
  }

  /** Finds the one element a target names, or says why it can't. */
  private async find(target: { locator: string } | { selector: string }) {
    const named = "locator" in target ? target.locator.trim() : undefined
    const ref = named && /^(?:aria-ref=)?e(\d+)$/.exec(named)?.[1]
    if (ref) {
      const { object } = await this.call<{ object: RemoteObject }>(
        "DOM.resolveNode",
        { backendNodeId: Number(ref) }
      ).catch(() => {
        throw new Missing(
          `${named} isn't on the page anymore. Take a new preview_snapshot.`
        )
      })
      return object.objectId ?? ""
    }
    const role =
      named &&
      /^role=([a-z]+)(?:\[name=(?:"([^"]*)"|'([^']*)')\])?$/i.exec(named)
    if (role) return await this.findRole(role[1] ?? "", role[2] ?? role[3])
    const text = named && /^text=(.+)$/s.exec(named)?.[1]
    const css =
      "selector" in target
        ? target.selector
        : target.locator.replace(/^css=/, "")
    const list = await this.call<Evaluated>("Runtime.evaluate", {
      expression: `(${findMatches})(${JSON.stringify(text ? "text" : "css")}, ${JSON.stringify(text || css)})`,
    })
    if (list.exceptionDetails) {
      throw new Error(`${JSON.stringify(css)} isn't a valid selector.`)
    }
    const { result } = await this.call<{
      result: { name: string; value?: RemoteObject }[]
    }>("Runtime.getProperties", {
      objectId: list.result.objectId,
      ownProperties: true,
    })
    const found = result.filter(({ name }) => /^\d+$/.test(name))
    return this.only(
      found.map(({ value }) => value?.objectId ?? ""),
      text ? `the text ${text}` : css
    )
  }

  private async findRole(role: string, name: string | undefined) {
    const { result } = await this.call<Evaluated>("Runtime.evaluate", {
      expression: "document",
    })
    const { nodes } = await this.call<{ nodes: AxNode[] }>(
      "Accessibility.queryAXTree",
      { objectId: result.objectId, role, accessibleName: name }
    )
    const shown = nodes.filter(({ ignored }) => !ignored)
    const objects = await Promise.all(
      shown.slice(0, 2).map(({ backendDOMNodeId }) =>
        this.call<{ object: RemoteObject }>("DOM.resolveNode", {
          backendNodeId: backendDOMNodeId,
        }).then(({ object }) => object.objectId ?? "")
      )
    )
    const what = `role=${role}${name === undefined ? "" : `[name="${name}"]`}`
    return this.only(objects, what, shown.length)
  }

  private only(objects: string[], what: string, count = objects.length) {
    const [first] = objects
    if (!first) throw new Missing(`Nothing on the page matches ${what}.`)
    if (count > 1) {
      throw new Error(
        `${count} elements match ${what}. Use a ref from preview_snapshot, or a more exact locator.`
      )
    }
    return first
  }

  /** Where an element can be clicked, once it's there, still and uncovered. */
  private async reach(
    target: Target,
    deadline: number
  ): Promise<{ point: Point; object?: string }> {
    if ("x" in target) return { point: { x: target.x, y: target.y } }
    let before: Point | undefined
    let reason = ""
    for (;;) {
      try {
        const object = await this.find(target)
        const point = await this.centerOf(object)
        if (!point) reason = "It isn't visible."
        else if (before?.x !== point.x || before.y !== point.y) {
          reason = "It keeps moving."
          before = point
        } else {
          const blocked = await this.callOn(object, blockedReason, [
            point.x,
            point.y,
          ])
          if (!blocked) return { point, object }
          reason = `It's ${blocked}.`
        }
      } catch (error) {
        if (!(error instanceof Missing)) throw error
        reason = error.message
        // A ref never comes back.
        if (reason.includes("anymore")) throw error
      }
      if (Date.now() > deadline) {
        const name = "locator" in target ? target.locator : target.selector
        throw new Error(`${name} can't be used. ${reason}`)
      }
      await wait(STEP_MS)
    }
  }

  private async centerOf(objectId: string): Promise<Point | undefined> {
    try {
      await this.call("DOM.scrollIntoViewIfNeeded", { objectId })
      const { quads } = await this.call<{ quads: number[][] }>(
        "DOM.getContentQuads",
        { objectId }
      )
      const { width, height } = this.size
      for (const quad of quads) {
        const xs = [0, 2, 4, 6].map((at) => quad[at] ?? 0)
        const ys = [1, 3, 5, 7].map((at) => quad[at] ?? 0)
        const left = Math.max(0, Math.min(...xs))
        const right = Math.min(width, Math.max(...xs))
        const top = Math.max(0, Math.min(...ys))
        const bottom = Math.min(height, Math.max(...ys))
        if (right - left >= 1 && bottom - top >= 1) {
          return { x: (left + right) / 2, y: (top + bottom) / 2 }
        }
      }
    } catch {
      // It has no box: it isn't drawn.
    }
    return undefined
  }

  /** Moves, presses or releases the mouse, with anything it drags. */
  async mouse(
    kind: "move" | "down" | "up",
    { x, y }: Point,
    {
      button = "left",
      isHeld = kind === "down",
      clickCount = 1,
      modifiers = [],
    }: {
      button?: MouseButton
      /** Whether the button is down during a move. */
      isHeld?: boolean
      clickCount?: number
      modifiers?: readonly Modifier[]
    } = {}
  ): Promise<void> {
    const bits = modifierBits(modifiers)
    if (kind === "down" && this.state.menu) this.change({ menu: undefined })
    const { drag } = this
    if (drag && kind !== "down") {
      const over = (type: string) =>
        this.call("Input.dispatchDragEvent", {
          type,
          x,
          y,
          data: drag.data,
          modifiers: bits,
        })
      if (!drag.isOver) {
        drag.isOver = true
        await over("dragEnter")
      }
      await over("dragOver")
      if (kind === "move") return
      this.drag = undefined
      await over("drop")
    }
    await this.call("Input.dispatchMouseEvent", {
      type: { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" }[
        kind
      ],
      x,
      y,
      modifiers: bits,
      button: kind === "move" && !isHeld ? "none" : button,
      buttons: isHeld ? { left: 1, right: 2, middle: 4 }[button] : 0,
      clickCount: kind === "move" ? 0 : clickCount,
    })
  }

  async wheel(
    { x, y }: Point,
    deltaX: number,
    deltaY: number,
    modifiers: readonly Modifier[] = []
  ): Promise<void> {
    await this.call("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX,
      deltaY,
      modifiers: modifierBits(modifiers),
    })
  }

  /** Presses or releases a key. */
  async key(
    kind: "down" | "up",
    { key, code, windowsVirtualKeyCode, text }: Key,
    modifiers: readonly Modifier[],
    isMac: boolean,
    isRepeat = false
  ): Promise<void> {
    // With a modifier held it's a shortcut, which types nothing.
    const isTyped = !modifiers.some(
      (one) => one === "Control" || one === "Meta"
    )
    const typed = kind === "down" && isTyped ? text : undefined
    await this.call("Input.dispatchKeyEvent", {
      type: kind === "up" ? "keyUp" : typed ? "keyDown" : "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode,
      nativeVirtualKeyCode: windowsVirtualKeyCode,
      modifiers: modifierBits(modifiers),
      autoRepeat: isRepeat,
      text: typed,
      unmodifiedText: typed,
      commands:
        kind === "down" ? editingCommands(key, modifiers, isMac) : undefined,
    })
  }

  async insertText(text: string): Promise<void> {
    await this.call("Input.insertText", { text })
  }

  /** Text being composed with an input method, before it's inserted. */
  async compose(text: string): Promise<void> {
    await this.call("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    })
  }

  async selectedText(): Promise<string> {
    const text = await this.evaluate(`(() => {
      let page = document
      while (page.activeElement?.contentDocument) page = page.activeElement.contentDocument
      const field = page.activeElement
      if (field && typeof field.selectionStart === "number" && field.type !== "password")
        return field.value.slice(field.selectionStart, field.selectionEnd)
      return String(page.getSelection() ?? "")
    })()`)
    return typeof text === "string" ? text : ""
  }

  private async point(point: Point, isClick: boolean): Promise<void> {
    this.hooks.onPointer?.(point, isClick)
  }

  /** Does what an action does, then lets the page react to it. */
  private async act<T>(
    patience: number,
    run: (deadline: number) => Promise<T>
  ) {
    const deadline = Date.now() + patience
    const result = await this.untilDialog(run(deadline))
    // A page takes a moment to start going somewhere.
    await wait(STEP_MS)
    if (this.state.isLoading) {
      await this.untilReady("domContentLoaded", 5000).catch(() => undefined)
    }
    return result
  }

  click(
    target: Target,
    {
      button = "left",
      clickCount = 1,
      modifiers = [],
      patience = DEFAULT_PATIENCE,
    }: {
      button?: MouseButton
      clickCount?: number
      modifiers?: readonly Modifier[]
      patience?: number
    } = {}
  ): Promise<void> {
    return this.act(patience, async (deadline) => {
      const { point } = await this.reach(target, deadline)
      await this.point(point, true)
      await this.mouse("move", point, { modifiers })
      for (let count = 1; count <= clickCount; count++) {
        const press = { button, clickCount: count, modifiers }
        await this.mouse("down", point, press)
        await this.mouse("up", point, press)
      }
    })
  }

  hover(target: Target, patience = DEFAULT_PATIENCE): Promise<void> {
    return this.act(patience, async (deadline) => {
      const { point } = await this.reach(target, deadline)
      await this.point(point, false)
      await this.mouse("move", point)
    })
  }

  type(
    text: string,
    target: Target | undefined,
    clear: boolean,
    patience = DEFAULT_PATIENCE
  ): Promise<void> {
    return this.act(patience, async (deadline) => {
      if (target) {
        const { point, object } = await this.reach(target, deadline)
        await this.point(point, true)
        if (object) {
          if (await this.callOn(object, fillPicker, [text])) return
          await this.call("DOM.focus", { objectId: object }).catch(() => {
            throw new Error("Nothing can be typed in that element.")
          })
        }
      }
      if (clear) {
        const { result } = await this.call<Evaluated>("Runtime.evaluate", {
          expression: "document.activeElement",
        })
        if (result.objectId) {
          await this.callOn(result.objectId, selectContent)
          // Typing over the selection replaces it. Nothing has to delete it.
          if (!text) await this.call("Input.dispatchKeyEvent", DELETE_KEY)
        }
      }
      if (text) await this.insertText(text)
    })
  }

  press(
    key: Key,
    modifiers: readonly Modifier[],
    isMac: boolean
  ): Promise<void> {
    return this.act(DEFAULT_PATIENCE, async () => {
      await this.key("down", key, modifiers, isMac)
      await this.key("up", key, modifiers, isMac)
    })
  }

  scroll(
    deltaX: number,
    deltaY: number,
    target: Target | undefined,
    patience = DEFAULT_PATIENCE
  ): Promise<void> {
    return this.act(patience, async (deadline) => {
      const { point } = target
        ? await this.reach(target, deadline)
        : { point: { x: this.size.width / 2, y: this.size.height / 2 } }
      await this.point(point, false)
      await this.wheel(point, deltaX, deltaY)
      // Smooth scrolling goes on after the event.
      await wait(150)
    })
  }

  select(
    target: Target,
    values: string[],
    patience = DEFAULT_PATIENCE
  ): Promise<string[]> {
    return this.act(patience, async (deadline) => {
      const { point, object } = await this.reach(target, deadline)
      if (!object) throw new Error("Name the <select> with a locator.")
      await this.point(point, true)
      return await this.callOn(object, chooseOptions, [values])
    })
  }

  dragTo(
    source: Target,
    target: Target,
    patience = DEFAULT_PATIENCE
  ): Promise<void> {
    return this.act(patience, async (deadline) => {
      const from = (await this.reach(source, deadline)).point
      await this.point(from, false)
      await this.mouse("move", from)
      await this.mouse("down", from)
      try {
        // Pages start a drag only once the mouse has moved a little.
        const start = { x: from.x + 6, y: from.y + 6 }
        await this.mouse("move", start, { isHeld: true })
        await wait(50)
        const to = (await this.reach(target, deadline)).point
        await this.point(to, true)
        for (const part of [0.5, 1, 1]) {
          const step = {
            x: start.x + (to.x - start.x) * part,
            y: start.y + (to.y - start.y) * part,
          }
          await this.mouse("move", step, { isHeld: true })
          await wait(30)
        }
        await this.mouse("up", to)
      } catch (error) {
        this.drag = undefined
        await this.mouse("up", from).catch(() => undefined)
        throw error
      }
    })
  }

  /** Gives files to a field, or to the picker that is open. */
  upload(
    files: string[],
    target: Target | undefined,
    patience = DEFAULT_PATIENCE
  ): Promise<void> {
    return this.act(patience, async (deadline) => {
      if (target && !("x" in target)) {
        // File fields are often hidden behind a button of their own.
        for (;;) {
          try {
            const objectId = await this.find(target)
            await this.call("DOM.setFileInputFiles", { files, objectId })
            return
          } catch (error) {
            if (!(error instanceof Missing) || Date.now() > deadline)
              throw error
          }
          await wait(STEP_MS)
        }
      }
      const { chooser } = this.state
      if (!chooser) {
        throw new Error(
          "No file picker is open. Click what opens it first, or name the file field with a locator."
        )
      }
      if (files.length > 1 && !chooser.isMultiple) {
        throw new Error("This picker takes one file.")
      }
      this.change({ chooser: undefined })
      if (files.length) {
        await this.call("DOM.setFileInputFiles", {
          files,
          backendNodeId: chooser.node,
        })
      }
    })
  }

  closeChooser(): void {
    this.change({ chooser: undefined })
  }

  /** Chooses an option of the open menu, or closes it without one. */
  async chooseOption(index: number | undefined): Promise<void> {
    this.change({ menu: undefined })
    if (index === undefined) return
    // The menu can be in any frame, and only one of them has it open.
    const { frameTree } = await this.call<{ frameTree: FrameTree }>(
      "Page.getFrameTree"
    )
    for (const { id } of listFrames(frameTree)) {
      const { executionContextId } = await this.call<{
        executionContextId: number
      }>("Page.createIsolatedWorld", { frameId: id, worldName: WORLD })
      const { result } = await this.call<Evaluated>("Runtime.evaluate", {
        contextId: executionContextId,
        expression: `typeof rcodeChoose === "function" && (rcodeChoose(${index}), rcodeChoose = undefined, true)`,
        returnByValue: true,
      })
      if (result.value === true) return
    }
  }

  /** Waits until everything asked for is there. */
  async waitFor(
    wanted: {
      target?: { locator: string } | { selector: string }
      text?: string
      urlIncludes?: string
    },
    patience = DEFAULT_PATIENCE
  ): Promise<void> {
    const deadline = Date.now() + patience
    let missing = ""
    const isThere = async (): Promise<boolean> => {
      const { target, text, urlIncludes } = wanted
      if (urlIncludes && !this.state.url.includes(urlIncludes)) {
        missing = `The address is ${this.state.url}.`
        return false
      }
      if (text) {
        const has = await this.evaluate(
          `(document.body?.innerText ?? "").includes(${JSON.stringify(text)})`
        )
        if (!has) {
          missing = `The page doesn't say ${JSON.stringify(text)}.`
          return false
        }
      }
      if (target && !(await this.centerOf(await this.find(target)))) {
        missing = "The element isn't visible."
        return false
      }
      return true
    }
    await this.untilDialog(
      (async () => {
        for (;;) {
          const is = await isThere().catch((error: unknown) => {
            missing = error instanceof Error ? error.message : String(error)
            return false
          })
          if (is) return
          if (Date.now() > deadline) {
            throw new Error(`It didn't happen in time. ${missing}`)
          }
          await wait(STEP_MS)
        }
      })()
    )
  }

  /** The page as an outline an agent can read and act on. */
  async readOutline(): Promise<string> {
    const read = async () => {
      const [{ nodes }, { frameTree }] = await Promise.all([
        this.call<{ nodes: AxNode[] }>("Accessibility.getFullAXTree"),
        this.call<{ frameTree: FrameTree }>("Page.getFrameTree"),
      ])
      const frames = await Promise.all(
        listFrames(frameTree)
          .slice(1, 20)
          .map(async ({ id: frameId }): Promise<FrameNodes | undefined> => {
            try {
              const [{ backendNodeId }, { nodes }] = await Promise.all([
                this.call<{ backendNodeId: number }>("DOM.getFrameOwner", {
                  frameId,
                }),
                this.call<{ nodes: AxNode[] }>("Accessibility.getFullAXTree", {
                  frameId,
                }),
              ])
              return { owner: backendNodeId, nodes }
            } catch {
              // Gone meanwhile, or of another site.
              return undefined
            }
          })
      )
      return writeOutline(
        nodes,
        frames.filter((frame) => frame !== undefined)
      )
    }
    return await this.untilDialog(
      within(read(), DEFAULT_PATIENCE, "The page took too long to be read.")
    )
  }

  /**
   * A picture of the view, as sharp as it's drawn. It never asks for a part of
   * it: the browser would change the page's size to take one.
   */
  async capture(format: "jpeg" | "png"): Promise<string> {
    const { data } = await this.call<{ data: string }>(
      "Page.captureScreenshot",
      { format, quality: format === "jpeg" ? 80 : undefined }
    )
    return data
  }

  /** What is at a point, for the person to comment on. */
  async pointAt({ x, y }: Point): Promise<PointedElement | undefined> {
    const found = await this.evaluate(
      `(${describePoint})(${Number(x)}, ${Number(y)})`
    )
    return (found as PointedElement | null) ?? undefined
  }
}

/** Nothing matches yet, which can still change. */
class Missing extends Error {}

type FrameTree = { frame: { id: string }; childFrames?: FrameTree[] }

function listFrames({ frame, childFrames = [] }: FrameTree): { id: string }[] {
  return [frame, ...childFrames.flatMap(listFrames)]
}

const DELETE_KEY = {
  type: "rawKeyDown",
  key: "Backspace",
  code: "Backspace",
  windowsVirtualKeyCode: 8,
  nativeVirtualKeyCode: 8,
}
