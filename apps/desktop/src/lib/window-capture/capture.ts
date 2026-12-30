import type { RegisteredRouter } from "@tanstack/react-router"
import { z } from "zod"
import { create } from "zustand"

import { addDraftFiles, renewDraft } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { showChatWindow, showMainWindow } from "@/lib/chat-windows/store"
import { useChatWindows } from "@/lib/chat-windows/windows"
import { clearError, showError } from "@/lib/errors"
import { invoke, listen, useHost } from "@/lib/host/host"
import { isMacTauri } from "@/lib/platform"
import { isModifierPair, toAccelerator } from "@/lib/shortcuts/keys"
import { refusal } from "@/lib/shortcuts/rules"
import {
  bindingsOf,
  findShortcut,
  isRecordingKeys,
  onRecordingChange,
  onShortcutsChange,
} from "@/lib/shortcuts/store"
import { useCapturePreferences } from "@/lib/window-capture/preferences"
import { captureDestination } from "@/lib/window-capture/route"
import { windowCaptureSourceSchema } from "@/models/history"

const CAPTURE_ERROR = "window-capture"
const SHORTCUT_ERROR = "window-capture-shortcut"
/** What Rust says when rcode itself is the front app. */
const IN_RCODE = "Switch to the window you want to capture"

export type CapturePermission = "screen" | "accessibility"
export type CapturePermissions = {
  /** Whether this macOS can capture a window at all (Sonoma or later). */
  supported: boolean
  screen: boolean
  accessibility: boolean
}

/** Whether this Mac can capture, once rcode has asked. */
export const useCaptureSupport = create<{ supported?: boolean }>(() => ({}))

/**
 * Reads the permissions, and whether this macOS can capture at all. Neither
 * asks macOS for anything.
 */
export async function readCapturePermissions(): Promise<CapturePermissions> {
  const permissions = await invoke<CapturePermissions>(
    "window_capture_permissions"
  )
  useCaptureSupport.setState({ supported: permissions.supported })
  return permissions
}

async function isSupported(): Promise<boolean> {
  const { supported } = useCaptureSupport.getState()
  return supported ?? (await readCapturePermissions()).supported
}

const choiceSchema = z.object({
  id: z.number(),
  pid: z.number(),
  app: z.string(),
  title: z.string(),
})

export type CaptureChoice = z.infer<typeof choiceSchema>

type Target =
  | { kind: "shortcut"; ticket: number }
  | ({ kind: "chosen" } & Pick<CaptureChoice, "id" | "pid">)

type Destination = ReturnType<typeof captureDestination>

export const useCapturePicker = create<{ destination?: Destination }>(
  () => ({})
)

type Feedback = { id: string; flash: boolean; animate: boolean }
export const useCaptureFeedback = create<{ recent?: Feedback }>(() => ({}))

export function captureAvailable(): boolean {
  return isMacTauri && !useHost.getState().computer
}

export function useCanCapture(): boolean {
  const computer = useHost((state) => state.computer)
  const enabled = useCapturePreferences((state) => state.enabled)
  const supported = useCaptureSupport((state) => state.supported)
  return isMacTauri && !computer && enabled && supported === true
}

/** Reads the main page's chat even while another app has focus. */
export function mainCaptureChat(router: RegisteredRouter): string | undefined {
  const match = router.state.matches.find(
    ({ routeId }) => routeId === "/_chat/chats/$chatId"
  )
  const params = match?.params
  return params && "chatId" in params && typeof params.chatId === "string"
    ? params.chatId
    : undefined
}

function destination(routeChatId?: string, explicit?: string): Destination {
  renewDraft()
  const { chats, saved, drafts, draftId } = useChatStore.getState()
  const known = (id: string | null | undefined) =>
    id && (chats[id] || saved[id] || drafts[id]) ? id : undefined
  return captureDestination(
    draftId,
    known(routeChatId),
    known(explicit ?? useChatWindows.getState().working)
  )
}

export async function chooseCaptureWindow(chatId?: string): Promise<void> {
  if (!captureAvailable() || !useCapturePreferences.getState().enabled) return
  if (!useCaptureSupport.getState().supported) return
  const { router } = await import("@/router")
  const current = destination(mainCaptureChat(router), chatId)
  useCapturePicker.setState({ destination: current })
  showMainWindow()
}

export async function listCaptureWindows(): Promise<CaptureChoice[]> {
  const choices = await invoke("list_capture_windows")
  return z.array(choiceSchema).parse(choices)
}

export function captureChosen(choice: CaptureChoice): void {
  const { destination } = useCapturePicker.getState()
  useCapturePicker.setState({ destination: undefined })
  if (destination) {
    void attachCapture(
      { kind: "chosen", id: choice.id, pid: choice.pid },
      destination
    )
  }
}

export function openCaptureSettings(permission: CapturePermission): void {
  void invoke("window_capture_open_settings", { permission }).catch((error) =>
    showError(error, "Couldn’t open System Settings")
  )
}

async function attachCapture(
  target: Target,
  destination: Destination
): Promise<void> {
  const { chatId, isNew } = destination
  try {
    const bytes = await invoke<ArrayBuffer>("capture_window", { target })
    const length = new DataView(bytes).getUint32(0, true)
    const capture = windowCaptureSourceSchema.parse(
      JSON.parse(new TextDecoder().decode(bytes.slice(4, 4 + length)))
    )
    const state = useChatStore.getState()
    if (!captureAvailable() || !useCapturePreferences.getState().enabled) return
    if (
      (state.chats[chatId] ?? state.saved[chatId])?.archivedAt ||
      (!state.chats[chatId] &&
        !state.saved[chatId] &&
        !state.drafts[chatId] &&
        state.draftId !== chatId)
    ) {
      throw new Error("The chat or draft closed before the capture finished.")
    }
    if (!useCapturePreferences.getState().includeText) delete capture.text
    const name = `Window capture ${crypto.randomUUID().slice(0, 8)}.png`
    const picture = new File([bytes.slice(4 + length)], name, {
      type: "image/png",
    })
    const attachment = addDraftFiles(chatId, [picture], false, capture)
    const opened = showChatWindow(chatId)
    if (!opened) {
      showMainWindow()
      const { router } = await import("@/router")
      if (
        isNew &&
        useChatStore.getState().draftId === chatId &&
        !state.chats[chatId]
      ) {
        await router.navigate({ to: "/new" })
      } else {
        await router.navigate({ to: "/chats/$chatId", params: { chatId } })
      }
    }
    if (!attachment) return
    const { sound, flash, animate } = useCapturePreferences.getState()
    if (flash || animate) {
      useCaptureFeedback.setState({
        recent: { id: attachment.id, flash, animate },
      })
      window.setTimeout(() => {
        if (useCaptureFeedback.getState().recent?.id === attachment.id) {
          useCaptureFeedback.setState({ recent: undefined })
        }
      }, 500)
    }
    if (sound) void invoke("play_window_capture_sound").catch(() => undefined)
    clearError(CAPTURE_ERROR)
  } catch (error) {
    if (!captureAvailable() || !useCapturePreferences.getState().enabled) return
    // The shortcut was pressed in rcode itself, so there's nothing in front
    // to take: let the person choose a window instead.
    if (target.kind === "shortcut" && String(error).includes(IN_RCODE)) {
      void chooseCaptureWindow(chatId)
      return
    }
    // Permission and capture errors don't include source app/window data.
    showMainWindow()
    showError(error, "Couldn’t capture the window", {
      id: CAPTURE_ERROR,
      action: String(error).includes("Screen Recording")
        ? {
            label: "Open System Settings",
            onAction: () => openCaptureSettings("screen"),
          }
        : undefined,
    })
  }
}

let configuration = Promise.resolve()

/** The main webview owns the global binding and every chat's drafts. */
export function startWindowCapture(
  activeChat: () => string | undefined
): () => void {
  if (!isMacTauri) return () => undefined
  let stopped = false
  const listener = listen("window-capture-trigger", (payload) => {
    if (
      typeof payload !== "number" ||
      stopped ||
      isRecordingKeys() ||
      !captureAvailable() ||
      !useCapturePreferences.getState().enabled
    )
      return
    void attachCapture(
      { kind: "shortcut", ticket: payload },
      destination(activeChat())
    )
  })
  function configure() {
    configuration = configuration
      .then(async () => {
        await listener
        const { enabled: preferred, includeText } =
          useCapturePreferences.getState()
        // On a macOS that can't capture, it stays off, so Rust never
        // refuses it at every launch.
        const enabled =
          !stopped && captureAvailable() && preferred && (await isSupported())
        const [key] = bindingsOf("capture.window")
        const shortcut = findShortcut("capture.window")
        const binding =
          key &&
          shortcut &&
          !isRecordingKeys() &&
          !refusal(key, shortcut, "mac")
            ? isModifierPair(key)
              ? key
              : toAccelerator(key)
            : undefined
        await invoke("configure_window_capture", {
          enabled,
          includeText,
          binding: binding ?? null,
        })
        clearError(SHORTCUT_ERROR)
      })
      .catch((error: unknown) => {
        if (!stopped)
          showError(error, "Couldn’t set the window capture shortcut", {
            id: SHORTCUT_ERROR,
          })
      })
  }
  const stopKeys = onShortcutsChange(configure)
  const stopRecording = onRecordingChange(configure)
  const stopHost = useHost.subscribe(configure)
  const stopPreferences = useCapturePreferences.subscribe(
    (current, previous) => {
      if (
        current.enabled !== previous.enabled ||
        current.includeText !== previous.includeText
      )
        configure()
    }
  )
  configure()
  return () => {
    stopped = true
    stopKeys()
    stopRecording()
    stopHost()
    stopPreferences()
    configure()
    void listener.then((stop) => stop()).catch(() => undefined)
  }
}
