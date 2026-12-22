import { Channel, invoke, isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import {
  type FileDiff,
  type SessionAnswer,
  type SessionEvent,
  type SessionSettings,
  sessionEventSchema,
} from "@/models/agents/session"
import type { AgentId } from "@/models/chat"

const batchSchema = z.array(z.unknown())

interface OpenOptions {
  chatId: string
  provider: AgentId
  /** Where the agent works. Without one it gets a folder of its own. */
  folder: string | undefined
  settings: SessionSettings
  onEvents: (events: SessionEvent[]) => void
}

/**
 * Reads a batch of events. One that isn't understood is left out by itself, so
 * it can't take the end of a turn with it.
 */
export function parseEvents(batch: unknown): SessionEvent[] {
  const events = batchSchema.safeParse(batch)
  return (events.data ?? []).flatMap((event) => {
    const parsed = sessionEventSchema.safeParse(event)
    if (parsed.success) return [parsed.data]
    // Only where it doesn't fit, since an event can hold private text.
    const places = parsed.error.issues.map(({ path }) => path.join("."))
    console.warn("Left out an agent event with unexpected fields:", places)
    return []
  })
}

/** Starts the agent of a chat, replacing the one it had. */
export async function openSession({
  chatId,
  provider,
  folder,
  settings,
  onEvents,
}: OpenOptions): Promise<void> {
  const events = new Channel<unknown>((batch) => {
    const known = parseEvents(batch)
    if (known.length) onEvents(known)
  })
  await call("open_session", {
    chatId,
    provider,
    folder: folder ?? null,
    settings,
    events,
  })
}

/** Sends a message. The reply arrives through the session's events. */
export async function sendTurn(
  chatId: string,
  text: string,
  attachments: string[],
  settings: SessionSettings
): Promise<void> {
  await call("send_turn", { chatId, text, attachments, settings })
}

export async function interruptTurn(chatId: string): Promise<void> {
  await call("interrupt_turn", { chatId })
}

export async function answerRequest(
  chatId: string,
  requestId: string,
  answer: SessionAnswer
): Promise<void> {
  await call("answer_request", { chatId, requestId, answer })
}

/** Ends the sessions a page left behind when it reloaded. */
export async function closeAllSessions(): Promise<void> {
  if (isTauri()) await call("close_all_sessions", {})
}

/** Copies a file to where the agent can read it, and returns its name there. */
export async function saveAttachment(
  chatId: string,
  file: File
): Promise<string> {
  assertDesktop()
  const bytes = new Uint8Array(await file.arrayBuffer())
  const name = await invoke<unknown>("save_attachment", bytes, {
    headers: { "chat-id": chatId, "file-name": encodeURIComponent(file.name) },
  }).catch(rethrow)
  return z.string().parse(name)
}

async function call(
  command: string,
  args: Record<string, unknown>
): Promise<void> {
  assertDesktop()
  await invoke(command, args).catch(rethrow)
}

function assertDesktop(): void {
  if (!isTauri()) {
    throw new Error("Agents only run in the desktop app.")
  }
}

function rethrow(error: unknown): never {
  throw error instanceof Error ? error : new Error(String(error))
}

/** Takes back edits, all or none. It fails when a file has changed since. */
export async function undoChanges(
  chatId: string,
  folder: string | undefined,
  diffs: readonly FileDiff[]
): Promise<void> {
  await invoke("undo_changes", { chatId, folder, diffs }).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
}

/** Shows a file of the chat's folder in the system's file manager. */
export async function showFile(
  chatId: string,
  folder: string | undefined,
  path: string
): Promise<void> {
  await invoke("show_file", { chatId, folder, path }).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
}
