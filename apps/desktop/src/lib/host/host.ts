import * as tauri from "@tauri-apps/api/core"
import * as tauriEvents from "@tauri-apps/api/event"
import { z } from "zod"
import { create } from "zustand"

import { Channel } from "@/lib/host/channel"
import {
  type Link,
  type Loss,
  openLink,
  type Payload,
  RefusedError,
} from "@/lib/host/link"
import {
  findWebServer,
  isWeb,
  SignedOutError,
  whenVisible,
} from "@/lib/host/web"

const COMPUTER_KEY = "rcode.computer"
const RETRY_MS = 1000

/** The other computer whose chats this window shows. In a browser, it's the
 * one that gave the page. */
const computerSchema = z.object({ id: z.string(), name: z.string() })

export type OpenComputer = z.infer<typeof computerSchema>

interface HostState {
  /**
   * Where the chats run: in this app, or in a server. `taken` means another
   * window has them, `lost` that the server is gone for now, and `signedOut`
   * that this browser isn't paired.
   */
  status: "connecting" | "app" | "server" | "taken" | "lost" | "signedOut"
  /** Set while the server is another computer's. */
  computer?: OpenComputer
  /** Why the server can't be reached. */
  error?: string
}

export const useHost = create<HostState>()(() => ({
  status: "connecting",
  computer: isWeb
    ? { id: "web", name: window.location.hostname }
    : readComputer(),
}))

/** Commands of the app itself, whoever runs the chats. */
export const OWN_COMMANDS: ReadonlySet<string> = new Set([
  "can_update_app",
  "list_devices",
  "start_device",
  "stop_device",
  "device_frame",
  "save_device_screenshot",
  "android_input",
  "android_wireless",
  "device_hub_status",
  "install_device_hub",
  "open_device_stream",
  "close_device_stream",
  "send_device_input",
  "read_device_stream",
  "device_elements",
  "control_device",
  "start_browser",
  "browser_call",
  "watch_browser",
  "drew_browser_frame",
  "leave_browser",
  "start_browser_recording",
  "stop_browser_recording",
  "save_browser_picture",
  "browser_upload_files",
  "browser_chat_files",
  "browser_import_sources",
  "browser_import_sites",
  "browser_import_icons",
  "import_browser_cookies",
  "clear_browser_sign_ins",
  "open_popout",
  "close_popout",
  "leave_popout",
  "host_connection",
  "server_status",
  "set_server",
  "open_computer",
  "set_menu_keys",
  "allow_chat_window",
  "show_chat_window",
  "close_chat_window",
  "show_main_window",
  "configure_window_capture",
  "window_capture_permissions",
  "window_capture_request",
  "window_capture_open_settings",
  "list_capture_windows",
  "capture_window",
  "play_window_capture_sound",
])
/** Commands that open something of the chats' computer on this screen. */
const SCREEN_COMMANDS = new Set([
  "show_file",
  "video_file",
  "reveal_context",
  "workspace_editors",
  "open_workspace",
  "show_terminal_app",
])

type Listener = (payload: unknown) => void

const listeners = new Map<string, Set<Listener>>()
const beforeLeaving = new Set<() => Promise<void>>()
let link: Link | undefined
let connection: Promise<void> | undefined
let isConnected = false

function readComputer(): OpenComputer | undefined {
  const text = globalThis.localStorage?.getItem(COMPUTER_KEY)
  if (!text) return undefined
  try {
    return computerSchema.safeParse(JSON.parse(text)).data
  } catch {
    return undefined
  }
}

/** Has the next page show the chats of another computer, or of this one. */
export function saveOpenComputer(computer: OpenComputer | undefined): void {
  if (computer) {
    const { id, name } = computer
    localStorage.setItem(COMPUTER_KEY, JSON.stringify({ id, name }))
  } else {
    localStorage.removeItem(COMPUTER_KEY)
  }
}

/** Whether the chats are on another computer than this window. */
export function isElsewhere(): boolean {
  return Boolean(useHost.getState().computer)
}

/**
 * Finds out who runs the chats and connects to it. Every command waits for
 * this. Without a server, this app runs them.
 */
export function connectHost(
  findAddress = findServer,
  onLost: (loss: Loss) => void = lose
): Promise<void> {
  connection ??= (async () => {
    if (!tauri.isTauri()) {
      isConnected = true
      useHost.setState({ status: "app" })
      return
    }
    try {
      const address = await findAddress()
      if (!address) {
        isConnected = true
        useHost.setState({ status: "app" })
        return
      }
      link = await openLink(address, {
        onEvent: (name, payload) => {
          for (const listener of listeners.get(name) ?? []) listener(payload)
        },
        onLeave: prepareToLeave,
        onLost,
      })
      isConnected = true
      useHost.setState({ status: "server" })
    } catch (error) {
      if (error instanceof RefusedError) {
        onLost(error.loss)
      } else if (error instanceof SignedOutError) {
        signOut(error)
      } else {
        useHost.setState({
          status: "lost",
          error: error instanceof Error ? error.message : String(error),
        })
        // It can be off or out of reach for a while. One on this computer
        // that can't start won't get better by itself.
        if (useHost.getState().computer) void comeBack()
      }
      // Nothing can run without it, and the window says what to do.
      await new Promise(() => undefined)
    }
  })()
  return connection
}

async function findServer(): Promise<string | null> {
  if (isWeb) {
    // A tab nobody looks at would take the chats from the window in use.
    await whenVisible()
    const { address, name } = await findWebServer()
    useHost.setState({ computer: { id: "web", name } })
    return address
  }
  const { computer } = useHost.getState()
  const address = computer
    ? await tauri.invoke("open_computer", { id: computer.id })
    : await tauri.invoke("host_connection")
  return z.string().nullish().parse(address) ?? null
}

/** The browser needs a code before it can do anything. */
function signOut({ message }: SignedOutError): void {
  useHost.setState({ status: "signedOut", error: message || undefined })
}

function lose(loss: Loss): void {
  useHost.setState({ status: loss === "taken" ? "taken" : "lost" })
  if (loss === "gone") void comeBack()
}

/** Waits for the server, starting it again if need be, and starts over. */
async function comeBack(): Promise<void> {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    try {
      await findServer()
      window.location.reload()
      return
    } catch (error) {
      if (error instanceof SignedOutError) {
        signOut(error)
        return
      }
      useHost.setState({
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

/** Saves something before another page takes the chats. */
export function onLeaving(save: () => Promise<void>): void {
  beforeLeaving.add(save)
}

/** Saves everything that isn't saved yet, before this page goes. */
export async function prepareToLeave(): Promise<void> {
  await Promise.all([...beforeLeaving].map((save) => save()))
}

function toTauri(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).map(([name, value]) => [
      name,
      value instanceof Channel
        ? new tauri.Channel((message) => value.onmessage(message))
        : value,
    ])
  )
}

/** Runs one of rcode's commands, wherever the chats are. */
export function invoke<T = unknown>(
  command: string,
  args: Record<string, unknown> = {},
  payload?: Payload
): Promise<T> {
  // At once when it can, so commands arrive in the order they were sent.
  return OWN_COMMANDS.has(command) || isConnected
    ? run<T>(command, args, payload)
    : connectHost().then(() => run<T>(command, args, payload))
}

async function run<T>(
  command: string,
  args: Record<string, unknown>,
  payload?: Payload
): Promise<T> {
  if (isWeb && OWN_COMMANDS.has(command)) {
    throw new Error("That only works in rcode’s desktop app.")
  }
  if (!link || OWN_COMMANDS.has(command)) {
    return payload
      ? tauri.invoke<T>(command, payload.bytes, { headers: payload.headers })
      : tauri.invoke<T>(command, toTauri(args))
  }
  if (SCREEN_COMMANDS.has(command)) {
    const { computer } = useHost.getState()
    if (!computer) return tauri.invoke<T>(command, toTauri(args))
    // There are no editors to list, which is no mistake.
    if (command === "workspace_editors") return [] as T
    throw new Error(`That’s on ${computer.name}, and only works there.`)
  }
  // Callers check what they get, as with Tauri's own.
  return (await link.invoke(command, args, payload)) as T
}

/** Listens for an event of the app or of whoever runs the chats. */
export async function listen(
  name: string,
  listener: Listener
): Promise<() => void> {
  const known = listeners.get(name) ?? new Set()
  known.add(listener)
  listeners.set(name, known)
  // The engine has no window, and only hears its server.
  const unlisten =
    "__TAURI_INTERNALS__" in globalThis
      ? await tauriEvents.listen(name, ({ payload }) => listener(payload))
      : undefined
  return () => {
    known.delete(listener)
    unlisten?.()
  }
}
