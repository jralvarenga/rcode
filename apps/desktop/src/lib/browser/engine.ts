import { z } from "zod"

import {
  type BrowserEvent,
  BrowserPage,
  type Call,
  type PageState,
} from "@/lib/browser/page"
import {
  addTab,
  type BrowserTab,
  changeTab,
  dropTab,
  findTab,
  rememberPage,
  selectTab,
  tabsOf,
  useBrowserStore,
} from "@/lib/browser/store"
import {
  DEFAULT_SIZE,
  pageSize,
  type Size,
  type Viewport,
} from "@/lib/browser/viewport"
import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import { errorMessage } from "@/lib/errors"
import { onLeaving } from "@/lib/host/host"
import {
  encoderSchema,
  type RecordingFile,
  recordingFileSchema,
} from "@/models/browser"

/**
 * Runs the built-in browser: starts it with the first tab that needs it, gives
 * each tab a page in it, and ends it a while after the last tab closes. A tab
 * from before a restart opens again once someone looks at it.
 */

/** How long the browser stays without tabs, in case another opens. */
const IDLE_MS = 60_000
/** How long the person has to stop before an agent goes on in the same tab. */
const PERSON_MS = 1500
const PERSON_PATIENCE_MS = 15_000
/** How long a call of an agent may take in all, since CLIs give up after a minute. */
const CALL_MS = 50_000

const bindingSchema = z.object({
  target: z.string(),
  session: z.string(),
  /** The dialog open in it when the last page let go. */
  dialog: z.record(z.string(), z.unknown()).optional(),
})
type Binding = z.infer<typeof bindingSchema>
const bindings = new Map<string, Binding>()
let running: Promise<void> | undefined
let isMacHost = false
let idle: ReturnType<typeof setTimeout> | undefined
/** The page of each tab, being opened or open. */
const opening = new Map<string, Promise<BrowserPage>>()
const pages = new Map<string, BrowserPage>()
/** The room each tab has in whatever shows it. */
const rooms = new Map<string, Size>()
const encoders = new Map<string, z.infer<typeof encoderSchema>>()
/** When the person last did something in each tab. */
const touched = new Map<string, number>()

const call: Call = <Result>(
  method: string,
  params: Record<string, unknown> = {},
  session?: string
) =>
  callDesktop(
    "browser_call",
    { session: session ?? null, method, params },
    // The protocol says what each command returns.
    z.custom<Result>(() => true)
  )

function connect(): Promise<void> {
  clearTimeout(idle)
  running ??= start().catch((error: unknown) => {
    running = undefined
    useBrowserStore.setState({ status: { kind: "off" } })
    throw error
  })
  return running
}

async function start(): Promise<void> {
  useBrowserStore.setState({ status: { kind: "starting" } })
  const events = onDesktopEvent(
    "browser-event",
    z.custom<BrowserEvent>(
      (event) =>
        typeof event === "object" && event !== null && "method" in event
    ),
    (event) => {
      if (event.method === "rcode.closed") {
        events.stop()
        forgetPages()
      } else receive(event)
    }
  )
  try {
    await events.ready
    const { tabs, isMac } = await callDesktop(
      "start_browser",
      {},
      z.object({
        tabs: z.record(z.string(), bindingSchema),
        isMac: z.boolean(),
      })
    )
    isMacHost = isMac
    bindings.clear()
    for (const [id, binding] of Object.entries(tabs)) bindings.set(id, binding)
    await Promise.all([
      call("Browser.setDownloadBehavior", { behavior: "deny" }),
      call("Target.setDiscoverTargets", { discover: true }),
    ])
  } catch (error) {
    events.stop()
    throw error
  }
  useBrowserStore.setState({ status: { kind: "running" } })
}

/** The browser ended, so every tab opens again when it's looked at. */
function forgetPages(): void {
  running = undefined
  opening.clear()
  bindings.clear()
  encoders.clear()
  for (const page of pages.values()) page.end()
  pages.clear()
  useBrowserStore.setState(({ tabs }) => ({
    status: { kind: "off" },
    tabs: tabs.map(({ id, chatId, url, title, viewport, colorScheme }) => ({
      id,
      chatId,
      url,
      title,
      viewport,
      colorScheme,
    })),
  }))
}

type TargetInfo = {
  targetId: string
  type: string
  url: string
  openerId?: string
}

function receive(event: BrowserEvent): void {
  const { method, params = {}, sessionId } = event
  if (method === "rcode.installing") {
    const { received, total } = params as { received: number; total: number }
    useBrowserStore.setState({
      status:
        received < total
          ? { kind: "installing", received, total }
          : { kind: "starting" },
    })
    return
  }
  if (!method.startsWith("Target.")) {
    if (!sessionId) return
    for (const page of pages.values()) {
      if (page.session === sessionId) page.receive(event)
    }
    return
  }
  const { targetInfo, targetId = targetInfo?.targetId } = params as {
    targetInfo?: TargetInfo
    targetId?: string
  }
  const id = [...bindings].find(([, page]) => page.target === targetId)?.[0]
  if (method === "Target.targetCreated" && targetInfo) {
    adopt(targetInfo)
  } else if (method === "Target.targetDestroyed" && id) {
    // The page closed itself.
    bindings.delete(id)
    release(id)
    dropTab(id)
  } else if (method === "Target.targetCrashed" && id) {
    release(id)
    changeTab(id, { failure: "This page crashed." })
    void call("Target.closeTarget", { targetId }).catch(() => undefined)
  }
}

/** Gives a window a page opened a tab of its own, from the same chat. */
function adopt({ type, targetId, openerId, url }: TargetInfo): void {
  if (
    type !== "page" ||
    !openerId ||
    [...bindings.values()].some((page) => page.target === targetId)
  )
    return
  const from = [...bindings].find(([, page]) => page.target === openerId)?.[0]
  const opener = findTab(from)
  if (!opener) return
  const { chatId, viewport } = opener
  const isShown = useBrowserStore.getState().current[chatId] === opener.id
  const id = addTab(chatId, url || "about:blank", isShown)
  changeTab(id, { viewport })
  const room = rooms.get(opener.id)
  if (room) rooms.set(id, room)
  const page = attach(id, targetId).then(async (page) => {
    // It may have loaded before anyone listened.
    const address = await page.evaluate("location.href").catch(() => undefined)
    if (typeof address === "string") page.setAddress(address)
    return page
  })
  keepOpening(id, page)
}

/** Holds a page while it opens, and says so in its tab when it can't. */
function keepOpening(id: string, page: Promise<BrowserPage>) {
  opening.set(id, page)
  page.catch((error: unknown) => {
    if (opening.get(id) !== page) return
    opening.delete(id)
    changeTab(id, { failure: errorMessage(error) })
  })
  return page
}

function follow(id: string, page: PageState): void {
  const { url, title, isLoading, failure } = page
  changeTab(id, {
    page,
    url,
    title: title === "about:blank" ? "" : title,
  })
  if (!isLoading && !failure && title) rememberPage(url, title)
}

async function attach(
  id: string,
  target: string,
  url?: string,
  existing?: Binding
): Promise<BrowserPage> {
  const sessionId =
    existing?.session ??
    (
      await call<{ sessionId: string }>("Target.attachToTarget", {
        targetId: target,
        flatten: true,
      })
    ).sessionId
  const page = new BrowserPage(
    call,
    target,
    sessionId,
    {
      onChange: (state) => {
        if (pages.get(id) === page) follow(id, state)
      },
      onPointer: ({ x, y }, isClick) => {
        const clicks = findTab(id)?.pointer?.clicks ?? 0
        changeTab(id, {
          pointer: { x, y, clicks: isClick ? clicks + 1 : clicks },
        })
        const encoder = encoders.get(id)
        if (encoder) {
          void call(
            "Runtime.evaluate",
            { expression: `rcodeRecorder.cursor(${x}, ${y}, ${isClick})` },
            encoder.session
          ).catch(() => undefined)
        }
      },
    },
    url
  )
  pages.set(id, page)
  if (existing) {
    // A dialog that was open before is never said again.
    if (existing.dialog) {
      page.receive({
        method: "Page.javascriptDialogOpening",
        params: existing.dialog,
      })
      // The page follows it from here.
      bindings.set(id, { ...existing, dialog: undefined })
    }
    void page.syncDocument().catch(() => undefined)
  } else {
    const binding = { target, session: sessionId }
    try {
      await page.start()
      await callDesktop("browser_bind_tab", { id, binding }, z.null())
      bindings.set(id, binding)
    } catch (error) {
      pages.delete(id)
      void call("Target.closeTarget", { targetId: target }).catch(
        () => undefined
      )
      throw error
    }
  }
  await fit(id, page)
  const { colorScheme } = findTab(id) ?? {}
  if (colorScheme) await page.setColorScheme(colorScheme)
  changeTab(id, { session: sessionId, failure: undefined })
  return page
}

/** The page of a tab, opened with the address it had when it isn't open. */
export function openPage(
  id: string,
  requestedUrl?: string
): Promise<BrowserPage> {
  const known = opening.get(id)
  if (known) return known
  changeTab(id, { failure: undefined })
  return keepOpening(
    id,
    connect().then(async () => {
      const existing = bindings.get(id)
      if (existing) {
        const page = await attach(
          id,
          existing.target,
          findTab(id)?.url,
          existing
        )
        if (requestedUrl)
          void page.navigate(requestedUrl, "none").catch(() => undefined)
        return page
      }
      const { targetId } = await call<{ targetId: string }>(
        "Target.createTarget",
        { url: "about:blank" }
      )
      const page = await attach(id, targetId, findTab(id)?.url)
      // It may have been sent elsewhere meanwhile.
      const url = findTab(id)?.url
      if (url && url !== "about:blank") {
        // The tab itself says when its page can't be opened.
        void page.navigate(url, "none").catch(() => undefined)
      }
      return page
    })
  )
}

/** Goes where the person asked. The tab itself says when it can't. */
export async function visit(id: string, url: string): Promise<void> {
  touch(id)
  if (opening.has(id)) {
    const page = await opening.get(id)
    await page?.navigate(url, "none")
  } else {
    // It opens with this address, and shows it while the browser starts.
    changeTab(id, { url, title: "" })
    await openPage(id, url)
  }
}

/** Whether Chromium runs on macOS, which uses different key commands. */
export function browserIsMac(): boolean {
  return isMacHost
}

/** The page of a tab, if the browser has it open. */
export function getPage(id: string): BrowserPage | undefined {
  return pages.get(id)
}

function release(id: string): void {
  pages.get(id)?.end()
  pages.delete(id)
  opening.delete(id)
  encoders.delete(id)
  touched.delete(id)
  changeTab(id, {
    page: undefined,
    session: undefined,
    recording: undefined,
    pointer: undefined,
    isAgentActing: false,
  })
}

/** Closes a tab, its recording included. */
export function closeBrowserTab(id: string): void {
  const tab = findTab(id)
  const page = pages.get(id)
  const binding = bindings.get(id)
  const encoder = encoders.get(id)
  const pending = opening.get(id)
  release(id)
  rooms.delete(id)
  dropTab(id)
  const close = (targetId: string) =>
    call("Target.closeTarget", { targetId }).catch(() => undefined)
  if (pending) {
    // A target being attached can register itself just before this closes it.
    void pending.then(({ target }) => close(target)).catch(() => undefined)
  } else if (binding) {
    void close(binding.target)
  } else {
    // The window may have just taken over from an engine with this tab open.
    void callDesktop("browser_close_tab", { id }, z.null()).catch(
      () => undefined
    )
  }
  if (encoder && page && tab) {
    void callDesktop(
      "stop_browser_recording",
      {
        chatId: tab.chatId,
        session: page.session,
        encoderSession: encoder.session,
        encoderTarget: encoder.target,
      },
      recordingFileSchema
    ).catch(() => close(encoder.target))
  }
  endWhenIdle()
}

/** Ends the browser a while after its last tab, in case another opens. */
function endWhenIdle(): void {
  if (useBrowserStore.getState().tabs.length > 0) return
  clearTimeout(idle)
  idle = setTimeout(() => {
    if (running && useBrowserStore.getState().tabs.length === 0) {
      void call("Browser.close").catch(() => undefined)
    }
  }, IDLE_MS)
}

/**
 * Runs `task` while the browser runs, starting it if it must, and lets it end
 * afterwards when no tab needs it. For what goes into the browser itself,
 * like imported sign-ins. With `staysOpen` it waits for a tab instead, and
 * ends after that one closes.
 */
export async function withBrowser<T>(
  task: () => Promise<T>,
  staysOpen: (result: T) => boolean = () => false
): Promise<T> {
  await connect()
  let isNeeded = false
  try {
    const result = await task()
    isNeeded = staysOpen(result)
    return result
  } finally {
    if (!isNeeded) endWhenIdle()
  }
}

/** Closes every tab of a chat that is gone. */
export function closeBrowserTabs(chatId: string): void {
  for (const { id } of tabsOf(useBrowserStore.getState(), chatId)) {
    closeBrowserTab(id)
  }
}

/** Closes the pages of chats that are gone, like a New chat never sent. */
export function closeLostTabs(exists: (chatId: string) => boolean): void {
  for (const { id, chatId } of useBrowserStore.getState().tabs) {
    if (!exists(chatId)) closeBrowserTab(id)
  }
}

/** Loads a tab again, from nothing when its page is gone. */
export async function reloadTab(id: string): Promise<void> {
  const page = pages.get(id)
  if (!page) {
    await openPage(id)
    return
  }
  const { failure, url } = page.state
  if (failure) await page.navigate(url, "none")
  else await page.reload()
}

async function fit(id: string, page: BrowserPage): Promise<void> {
  const tab = findTab(id)
  if (!tab) return
  const size = pageSize(tab.viewport, rooms.get(id) ?? DEFAULT_SIZE)
  const { width, height } = page.size
  if (size.width === width && size.height === height) return
  await page.resize(size)
  changeTab(id, { size })
}

/** Says how much room a tab's page has where it's shown. */
export async function setRoom(id: string, size: Size): Promise<void> {
  rooms.set(id, size)
  const page = pages.get(id)
  if (page) await fit(id, page)
}

export async function setViewport(
  id: string,
  viewport: Viewport
): Promise<void> {
  changeTab(id, { viewport })
  const page = pages.get(id)
  if (page) await fit(id, page)
}

export async function setColorScheme(
  id: string,
  colorScheme: NonNullable<BrowserTab["colorScheme"]>
): Promise<void> {
  changeTab(id, { colorScheme })
  await (await openPage(id)).setColorScheme(colorScheme)
}

/** Notes that the person is using a tab, so its agent waits. */
export function touch(id: string): void {
  touched.set(id, Date.now())
}

/** When a call that starts now has to be over. */
export function callEnd(): number {
  return Date.now() + CALL_MS
}

/** How much of `patience` a call that has to be over at `by` has left. */
export function timeLeft(by: number, patience: number): number {
  return Math.max(1, Math.min(patience, by - Date.now()))
}

/**
 * Does something in a tab for an agent, once the person isn't using it. It has
 * to be over at `by`, so `run` limits what it waits for with `timeLeft`.
 */
export async function actAsAgent<T>(
  id: string,
  by: number,
  run: (page: BrowserPage) => Promise<T>
): Promise<T> {
  const page = await openPage(id)
  return await page.turns.run(async () => {
    const deadline = Date.now() + timeLeft(by, PERSON_PATIENCE_MS)
    while (Date.now() - (touched.get(id) ?? 0) < PERSON_MS) {
      if (Date.now() > deadline) {
        throw new Error(
          "The person is using this tab right now. Go on with something else, or open a tab of your own with reuseExistingTab: false."
        )
      }
      await new Promise((done) => setTimeout(done, 200))
    }
    changeTab(id, { isAgentActing: true })
    try {
      return await run(page)
    } finally {
      changeTab(id, { isAgentActing: false })
    }
  }, by)
}

export async function startRecording(
  id: string,
  by: "agent" | "person"
): Promise<void> {
  const page = await openPage(id)
  if (findTab(id)?.recording) {
    throw new Error("This tab is being recorded already.")
  }
  changeTab(id, { recording: { startedAt: Date.now(), by } })
  try {
    const encoder = await callDesktop(
      "start_browser_recording",
      { session: page.session },
      encoderSchema
    )
    encoders.set(id, encoder)
  } catch (error) {
    changeTab(id, { recording: undefined })
    throw error
  }
}

/** Ends a recording and returns its video, saved with the chat's files. */
export async function stopRecording(id: string): Promise<RecordingFile> {
  const tab = findTab(id)
  const encoder = encoders.get(id)
  if (!tab?.session || !encoder) {
    throw new Error("This tab isn't being recorded.")
  }
  encoders.delete(id)
  changeTab(id, { recording: undefined })
  return await callDesktop(
    "stop_browser_recording",
    {
      chatId: tab.chatId,
      session: tab.session,
      encoderSession: encoder.session,
      encoderTarget: encoder.target,
    },
    recordingFileSchema
  )
}

onLeaving(async () => {
  await Promise.allSettled([...encoders.keys()].map((id) => stopRecording(id)))
})

/** Opens an empty tab for the person, ready for an address. */
export function openInNewTab(chatId: string): string {
  const id = addTab(chatId, "about:blank")
  changeTab(id, { wantsAddress: true })
  selectTab({ id, chatId })
  return id
}
