import { z } from "zod"

import {
  actAsAgent,
  callEnd,
  closeBrowserTab,
  openPage,
  setColorScheme,
  setViewport,
  startRecording,
  stopRecording,
  timeLeft,
} from "@/lib/browser/engine"
import { readChord } from "@/lib/browser/keys"
import type { Target } from "@/lib/browser/page"
import { trimPicture } from "@/lib/browser/picture"
import { openPlayer } from "@/lib/browser/player-store"
import {
  addTab,
  type BrowserTab,
  currentTabOf,
  findTab,
  selectTab,
  tabsOf,
  useBrowserStore,
} from "@/lib/browser/store"
import { readAddress } from "@/lib/browser/url"
import {
  MAX_SIDE,
  MIN_SIDE,
  type Viewport,
  viewportPresetIds,
} from "@/lib/browser/viewport"
import { usePreferences } from "@/lib/chat/preferences"
import { callDesktop } from "@/lib/desktop"
import { isElsewhere } from "@/lib/host/host"
import {
  type AgentTool,
  type Caller,
  PictureAnswer,
  refuseUnasked,
  tool,
} from "@/lib/orchestration/tool"
import { isDesktopApp, isMac } from "@/lib/platform"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { workFolder } from "@/lib/worktrees/workspace"
import type { Conversation } from "@/models/chat"

/** Longest a call waits, since CLIs give up on a tool after about a minute. */
const MAX_PATIENCE = 45_000
/** Longest it waits for the browser itself, so some time is left to use it. */
const READY_PATIENCE = 40_000

const tabId = z
  .string()
  .max(100)
  .optional()
  .describe("A tab from preview_status. The one used last when left out.")
const timeoutMs = z
  .number()
  .int()
  .min(1)
  .max(MAX_PATIENCE)
  .default(15_000)
  .describe("Default 15000, 45000 at most.")
const url = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .describe("An http(s) address. A bare host gets https, or http on localhost.")
const port = z
  .object({
    port: z.number().int().min(1).max(65_535),
    protocol: z.enum(["http", "https"]).default("http"),
    path: z
      .string()
      .max(4096)
      .default("/")
      .describe("Path, query and fragment, such as /settings?tab=account."),
  })
  .describe("A dev server on this computer.")
const locator = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .describe(
    'One element: a ref from preview_snapshot (`aria-ref=e12`), `role=button[name="Save"]`, `text=Save` or a CSS selector.'
  )
const readiness = z
  .enum(["load", "domContentLoaded", "none"])
  .default("load")
  .describe("What to wait for. `none` returns at once.")

function findOwn(chat: Conversation, id: string | undefined): BrowserTab {
  const state = useBrowserStore.getState()
  const tab = id
    ? tabsOf(state, chat.id).find((one) => one.id === id)
    : currentTabOf(state, chat.id)
  if (tab) return tab
  throw new Error(
    id
      ? "This chat has no browser tab with that id. preview_status lists them."
      : "This chat has no browser tab. Open one with preview_open."
  )
}

function address(
  url: string | undefined,
  target: z.output<typeof port> | undefined
): string | undefined {
  if (url && target) throw new Error("Provide url or target, not both.")
  if (target) {
    const path = target.path.startsWith("/") ? target.path : `/${target.path}`
    return `${target.protocol}://localhost:${target.port}${path}`
  }
  if (!url) return undefined
  const read = readAddress(url)
  if (!read) throw new Error("Only http(s) addresses can be opened.")
  return read
}

/** A tab as its agent sees it. */
function describe(id: string): Record<string, unknown> {
  const tab = findTab(id)
  if (!tab) throw new Error("This tab was closed.")
  const { page, size, viewport, recording, failure } = tab
  const dialog = page?.dialog
  const error = page?.failure ?? failure
  return {
    tabId: id,
    url: tab.url,
    title: tab.title,
    loading: page?.isLoading ?? false,
    ...(error && { loadError: error }),
    ...(size && { viewport: { mode: viewport.mode, ...size } }),
    ...(dialog && { dialog }),
    ...(page?.chooser && {
      fileChooser: { multiple: page.chooser.isMultiple },
    }),
    ...(recording && { recording: true }),
  }
}

/** Lets the person see what the agent opened, over the chat. */
function show({ id, chatId }: { id: string; chatId: string }): void {
  selectTab({ id, chatId })
  if (usePreferences.getState().showBrowser) {
    openPlayer(chatId, { kind: "browser", tabId: id })
  }
}

const actions = z.enum([
  "click",
  "type",
  "hover",
  "select",
  "drag",
  "upload",
  "press",
  "scroll",
])

/**
 * Refuses where the browser isn't this chat's to use. It runs in this app and
 * keeps the person's sign-ins, so the engine, a browser tab and a window that
 * shows another computer's chats have none. Only the person's own messages can
 * drive it, never a guest's, an outside app's, a workflow's or another agent's.
 */
function checkAllowed(caller: Caller): void {
  if (isElsewhere() || !isDesktopApp) {
    throw new Error(
      "The built-in browser only works while rcode’s desktop app on the computer you run on has this chat open. Ask the person to open it there."
    )
  }
  refuseUnasked(caller)
}

/** The browser tools, with the names and inputs T3 Code gives them. */
const tools = [
  tool({
    name: "preview_status",
    description:
      "List this chat's tabs in rcode's built-in browser, with each one's address, title, size, and any open dialog or file picker.",
    isReadOnly: true,
    schema: z.object({}),
    run: async (_, { chat }) => {
      const state = useBrowserStore.getState()
      return {
        currentTabId: currentTabOf(state, chat.id)?.id ?? null,
        tabs: tabsOf(state, chat.id).map(({ id }) => describe(id)),
      }
    },
  }),
  tool({
    name: "preview_open",
    description:
      "Open a page in rcode's built-in browser, which the person sees beside the chat. Pass `target: { port }` for a dev server. It reuses the current tab unless `reuseExistingTab` is false. The browser keeps the person's sign-ins, and is downloaded the first time.",
    schema: z.object({
      url: url.optional(),
      target: port.optional(),
      tabId,
      reuseExistingTab: z
        .boolean()
        .default(true)
        .describe("False opens a new tab."),
      show: z
        .boolean()
        .default(true)
        .describe("False keeps it in the background."),
      readiness,
      timeoutMs,
    }),
    run: async (input, { chat }) => {
      const by = callEnd()
      if (input.tabId && !input.reuseExistingTab) {
        throw new Error("tabId can't be combined with reuseExistingTab: false.")
      }
      const wanted = address(input.url, input.target)
      const known =
        input.tabId || input.reuseExistingTab
          ? input.tabId
            ? findOwn(chat, input.tabId)
            : currentTabOf(useBrowserStore.getState(), chat.id)
          : undefined
      const id = known?.id ?? addTab(chat.id, "about:blank", input.show)
      if (input.show) show({ id, chatId: chat.id })
      await ready(id, by)
      if (wanted) {
        await actAsAgent(id, by, (page) =>
          page.navigate(wanted, input.readiness, timeLeft(by, input.timeoutMs))
        )
      }
      return describe(id)
    },
  }),
  tool({
    name: "preview_navigate",
    description:
      "Go to another address in a tab, or back, forward or reload with `history`. Provide exactly one of url, target and history.",
    schema: z.object({
      url: url.optional(),
      target: port.optional(),
      history: z.enum(["back", "forward", "reload"]).optional(),
      tabId,
      readiness,
      timeoutMs,
    }),
    run: async ({ history, ...input }, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, input.tabId)
      const wanted = address(input.url, input.target)
      if (Boolean(wanted) === Boolean(history)) {
        throw new Error("Provide exactly one of url, target and history.")
      }
      await ready(id, by)
      await actAsAgent(id, by, async (page) => {
        if (wanted) {
          await page.navigate(
            wanted,
            input.readiness,
            timeLeft(by, input.timeoutMs)
          )
          return
        }
        if (history === "reload") await page.reload()
        else await page.go(history === "back" ? -1 : 1)
        await page.settle(input.readiness, timeLeft(by, input.timeoutMs))
      })
      return describe(id)
    },
  }),
  tool({
    name: "preview_close",
    description: "Close one of this chat's browser tabs.",
    schema: z.object({ tabId: z.string().max(100) }),
    run: async (input, { chat }) => {
      closeBrowserTab(findOwn(chat, input.tabId).id)
      return { closed: true }
    },
  }),
  tool({
    name: "preview_dialog",
    description:
      "Answer the alert, confirm or prompt a page opened. The page stands still until then.",
    schema: z.object({
      accept: z.boolean(),
      promptText: z.string().max(10_000).optional(),
      tabId,
    }),
    run: async ({ accept, promptText, tabId }, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, tabId)
      await (await ready(id, by)).answerDialog(accept, promptText)
      return describe(id)
    },
  }),
  tool({
    name: "preview_resize",
    description: `Change the page's size: \`fill\` follows the view, \`freeform\` takes width and height, \`preset\` is a device's size (${viewportPresetIds.join(", ")}). It changes the size only, not what the browser says it is.`,
    schema: z.object({
      mode: z.enum(["fill", "freeform", "preset"]),
      width: z.number().int().min(MIN_SIDE).max(MAX_SIDE).optional(),
      height: z.number().int().min(MIN_SIDE).max(MAX_SIDE).optional(),
      preset: z.enum(viewportPresetIds).optional(),
      orientation: z.enum(["portrait", "landscape"]).default("portrait"),
      tabId,
    }),
    run: async (input, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, input.tabId)
      await ready(id, by)
      await setViewport(id, readViewport(input))
      return describe(id)
    },
  }),
  tool({
    name: "preview_set_appearance",
    description:
      "Set what the page gets for `prefers-color-scheme`. `system` takes it back.",
    schema: z.object({
      colorScheme: z.enum(["system", "light", "dark"]),
      tabId,
    }),
    run: async ({ colorScheme, tabId }, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, tabId)
      await ready(id, by)
      await setColorScheme(id, colorScheme)
      return { ...describe(id), colorScheme }
    },
  }),
  tool({
    name: "preview_snapshot",
    description:
      "Read a tab: an outline of the page whose refs preview_act takes, and its latest console messages and failed requests. Refs last until the page changes. `includeImage` also returns what it looks like, where a place in the image is the same place in the page. To show the person a screenshot, use `save` and put the returned path as an <img> in html_render.",
    isReadOnly: true,
    schema: z.object({
      tabId,
      includeImage: z
        .boolean()
        .default(false)
        .describe("Only when you have to see the page."),
      save: z
        .boolean()
        .default(false)
        .describe("Also saves a PNG and returns its screenshotPath."),
    }),
    run: async ({ tabId, includeImage, save }, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, tabId)
      const page = await ready(id, by)
      if (page.state.dialog) return describe(id)
      const outline = await page.readOutline()
      const image = includeImage
        ? await trimPicture(await page.capture("jpeg"), { type: "image/jpeg" })
        : undefined
      const screenshotPath = save
        ? await callDesktop(
            "save_browser_picture",
            {
              chatId: chat.id,
              data: await page.capture("png"),
            },
            z.string()
          )
        : undefined
      const answer = {
        ...describe(id),
        ...(screenshotPath && { screenshotPath }),
        page: outline,
        console: page.log
          .slice(-20)
          .map(({ level, text }) => `${level}: ${text}`),
        failedRequests: page.network
          .slice(-20)
          .map(
            ({ method, url, status, error }) =>
              `${method} ${url}: ${error ?? status}`
          ),
      }
      return image
        ? new PictureAnswer(answer, { data: image, mimeType: "image/jpeg" })
        : answer
    },
  }),
  tool({
    name: "preview_act",
    description:
      "Act in a tab. Name the element with `locator`, or a place with x and y. click: `button`, `clickCount`. type: `text`, and `clear` replaces what is there. hover. select: `values` of a native <select>, by value or label. drag: `source` onto `target`. upload: `paths` for the open file picker, or for the file field `locator` names. press: a `key` such as Enter or Control+A, for the focused element. scroll: `deltaY` down or `deltaX` right, over the page or `locator`. It waits until the element can be used.",
    schema: z.object({
      action: actions,
      locator: locator.optional(),
      selector: z.string().trim().min(1).max(2000).optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      button: z.enum(["left", "right", "middle"]).default("left"),
      clickCount: z.number().int().min(1).max(3).default(1),
      text: z.string().max(100_000).optional(),
      clear: z.boolean().default(false),
      values: z.array(z.string()).max(100).optional(),
      source: locator.optional(),
      target: locator.optional(),
      paths: z
        .array(z.string().min(1))
        .max(20)
        .optional()
        .describe("Files in this chat's folders."),
      key: z.string().min(1).max(40).optional(),
      modifiers: z
        .array(z.enum(["Alt", "Control", "Meta", "Shift"]))
        .default([]),
      deltaX: z.number().default(0),
      deltaY: z.number().default(0),
      tabId,
      timeoutMs,
    }),
    run: async (input, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, input.tabId)
      const before = tabsOf(useBrowserStore.getState(), chat.id)
      await ready(id, by)
      const selected = await act(id, input, chat, by)
      const opened = tabsOf(useBrowserStore.getState(), chat.id)
        .filter((tab) => !before.some((one) => one.id === tab.id))
        .map((tab) => tab.id)
      return {
        // Its own action can have closed it.
        ...(findTab(id) ? describe(id) : { tabId: id, closed: true }),
        ...(selected && { selected }),
        ...(opened.length && { openedTabs: opened }),
      }
    },
  }),
  tool({
    name: "preview_evaluate",
    description:
      "Run JavaScript in the page and get its value, up to 64 KB of JSON. It can change the page, so read with preview_snapshot when that is enough.",
    schema: z.object({
      expression: z.string().trim().min(1).max(64_000),
      awaitPromise: z.boolean().default(true),
      tabId,
      timeoutMs,
    }),
    run: async ({ expression, awaitPromise, tabId, timeoutMs }, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, tabId)
      await ready(id, by)
      const value = await actAsAgent(id, by, (page) =>
        page.run(expression, awaitPromise, timeLeft(by, timeoutMs))
      )
      return { value }
    },
  }),
  tool({
    name: "preview_wait_for",
    description:
      "Wait until everything given is there: a visible element, a text (case counts) and a part of the address.",
    isReadOnly: true,
    schema: z.object({
      locator: locator.optional(),
      selector: z.string().trim().min(1).max(2000).optional(),
      text: z.string().min(1).max(2000).optional(),
      urlIncludes: z.string().min(1).max(2000).optional(),
      tabId,
      timeoutMs,
    }),
    run: async (input, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, input.tabId)
      const { text, urlIncludes } = input
      const target = readElement(input)
      if (!target && !text && !urlIncludes) {
        throw new Error("Say what to wait for.")
      }
      const page = await ready(id, by)
      await page.waitFor(
        { target, text, urlIncludes },
        timeLeft(by, input.timeoutMs)
      )
      return describe(id)
    },
  }),
  tool({
    name: "preview_recording_start",
    description:
      "Start recording a tab as a video, with your pointer in it. Stop it with preview_recording_stop.",
    schema: z.object({ tabId }),
    run: async ({ tabId }, { chat }) => {
      const by = callEnd()
      const { id } = findOwn(chat, tabId)
      await ready(id, by)
      await startRecording(id, "agent")
      return { tabId: id, recording: true, maxSizeBytes: 50 * 1024 * 1024 }
    },
  }),
  tool({
    name: "preview_recording_stop",
    description:
      "Stop recording and get the video's path. Put ![what it shows](path) in your reply and it plays there.",
    schema: z.object({ tabId }),
    run: async ({ tabId }, { chat }) => {
      const recorded = tabsOf(useBrowserStore.getState(), chat.id).filter(
        ({ recording }) => recording
      )
      const id =
        tabId ??
        (recorded.length === 1 ? recorded[0]?.id : findOwn(chat, tabId).id)
      const { path, bytes } = await stopRecording(findOwn(chat, id).id)
      return { tabId: id, path, sizeBytes: bytes }
    },
  }),
]

export const browserTools: readonly AgentTool[] = tools.map((one) => ({
  ...one,
  run: async (input, caller) => {
    checkAllowed(caller)
    return one.run(input, caller)
  },
}))

/** Gets a tab's page, without waiting for a download longer than a CLI does. */
async function ready(id: string, by: number) {
  const page = openPage(id)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(
      () => {
        const { status } = useBrowserStore.getState()
        const megabytes = (bytes: number) => Math.round(bytes / 1_000_000)
        fail(
          new Error(
            status.kind === "installing"
              ? `The browser is still being downloaded (${megabytes(status.received)} of ${megabytes(status.total)} MB). Try again in a minute.`
              : "The browser is taking long to start. Try again in a moment."
          )
        )
      },
      timeLeft(by, READY_PATIENCE)
    )
  })
  try {
    return await Promise.race([page, late])
  } finally {
    clearTimeout(timer)
  }
}

function readViewport({
  mode,
  width,
  height,
  preset,
  orientation,
}: {
  mode: Viewport["mode"]
  width?: number
  height?: number
  preset?: (typeof viewportPresetIds)[number]
  orientation: "portrait" | "landscape"
}): Viewport {
  if (mode === "freeform") {
    if (!width || !height) throw new Error("freeform needs width and height.")
    return { mode, width, height }
  }
  if (mode === "preset") {
    if (!preset) throw new Error("preset needs the name of a preset.")
    return { mode, preset, isLandscape: orientation === "landscape" }
  }
  return { mode }
}

function readElement({
  locator,
  selector,
}: {
  locator?: string
  selector?: string
}): { locator: string } | { selector: string } | undefined {
  if (locator && selector) {
    throw new Error("Provide locator or selector, not both.")
  }
  if (locator) return { locator }
  return selector ? { selector } : undefined
}

type Act = {
  action: z.infer<typeof actions>
  locator?: string
  selector?: string
  x?: number
  y?: number
  button: "left" | "right" | "middle"
  clickCount: number
  text?: string
  clear: boolean
  values?: string[]
  source?: string
  target?: string
  paths?: string[]
  key?: string
  modifiers: ("Alt" | "Control" | "Meta" | "Shift")[]
  deltaX: number
  deltaY: number
  timeoutMs: number
}

/** Runs one action, and returns the options a select has now. */
async function act(
  id: string,
  input: Act,
  chat: Conversation,
  by: number
): Promise<string[] | undefined> {
  const { action, x, y, modifiers } = input
  const patience = () => timeLeft(by, input.timeoutMs)
  const element = readElement(input)
  const hasPlace = x !== undefined && y !== undefined
  if ((x === undefined) !== (y === undefined)) {
    throw new Error("x and y go together.")
  }
  if (element && hasPlace) {
    throw new Error("Name an element or a place, not both.")
  }
  const target: Target | undefined =
    element ?? (hasPlace ? { x, y } : undefined)
  const need = <T>(value: T | undefined, name: string): T => {
    if (value === undefined) throw new Error(`${action} needs ${name}.`)
    return value
  }

  switch (action) {
    case "click": {
      const { button, clickCount } = input
      const on = need(target, "a locator, or x and y")
      await actAsAgent(id, by, (page) =>
        page.click(on, { button, clickCount, modifiers, patience: patience() })
      )
      return
    }
    case "hover": {
      const on = need(target, "a locator, or x and y")
      await actAsAgent(id, by, (page) => page.hover(on, patience()))
      return
    }
    case "type": {
      const text = need(input.text, "text")
      await actAsAgent(id, by, (page) =>
        page.type(text, target, input.clear, patience())
      )
      return
    }
    case "select": {
      const on = need(element, "a locator")
      const values = need(input.values, "values")
      return await actAsAgent(id, by, (page) =>
        page.select(on, values, patience())
      )
    }
    case "drag": {
      const source = need(input.source, "source")
      const onto = need(input.target, "target")
      await actAsAgent(id, by, (page) =>
        page.dragTo({ locator: source }, { locator: onto }, patience())
      )
      return
    }
    case "upload": {
      const files = await callDesktop(
        "browser_upload_files",
        {
          chatId: chat.id,
          folder: workFolder(chat) ?? null,
          otherFolders: otherFolders(
            useProjectStore.getState().projects,
            chat.folder
          ),
          paths: need(input.paths, "paths"),
        },
        z.array(z.string())
      )
      await actAsAgent(id, by, (page) =>
        page.upload(files, element, patience())
      )
      return
    }
    case "press": {
      const chord = readChord(need(input.key, "key"))
      if (!chord) {
        throw new Error(`${input.key} isn't a key. Use names such as Enter.`)
      }
      const held = [...new Set([...chord.modifiers, ...modifiers])]
      await actAsAgent(id, by, (page) => page.press(chord.key, held, isMac))
      return
    }
    case "scroll": {
      const { deltaX, deltaY } = input
      if (!deltaX && !deltaY) throw new Error("scroll needs deltaX or deltaY.")
      await actAsAgent(id, by, (page) =>
        page.scroll(deltaX, deltaY, target, patience())
      )
      return
    }
  }
}
