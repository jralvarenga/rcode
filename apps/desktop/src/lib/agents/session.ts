import { Channel, convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import {
  type FileDiff,
  type SessionAnswer,
  type SessionEvent,
  type SessionSettings,
  sessionEventSchema,
  type TurnExtras,
} from "@/models/agents/session"
import type { AgentId } from "@/models/chat"

const batchSchema = z.array(z.unknown())

interface OpenOptions {
  chatId: string
  provider: AgentId
  /** Where the agent works. Without one it gets a folder of its own. */
  folder: string | undefined
  /** The rest of its project's folders, where it may work too. */
  otherFolders: string[]
  settings: SessionSettings
  /** The conversation to go on with, from before a restart. */
  resume?: string
  /** Whether to list the files each turn changed. */
  followsChanges?: boolean
  /** Whether to predict what the person writes after each reply. */
  suggests?: boolean
  /** Whether it may start and follow other chats with rcode's own tools. */
  hasTools?: boolean
  /** Whether it gets the MCP servers of Settings. */
  hasServers?: boolean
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
  otherFolders,
  settings,
  resume,
  followsChanges = true,
  suggests = false,
  hasTools = false,
  hasServers = false,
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
    otherFolders,
    settings,
    resume: resume ?? null,
    followChanges: followsChanges,
    suggest: suggests,
    tools: hasTools,
    servers: hasServers,
    events,
  })
}

/** Sends a message. The reply arrives through the session's events. */
export async function sendTurn(
  chatId: string,
  text: string,
  attachments: string[],
  settings: SessionSettings,
  suggest = false,
  { mentions = [], goal, command }: TurnExtras = {}
): Promise<void> {
  await call("send_turn", {
    chatId,
    text,
    attachments,
    settings,
    suggest,
    mentions,
    goal: goal ?? null,
    command: command ?? null,
  })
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

/** Ends a chat's session. Its next message starts another. */
export async function closeSession(
  chatId: string,
  endsCommands = false
): Promise<void> {
  if (isTauri()) await call("close_session", { chatId, endsCommands })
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

/** Reads back the chat's copy of a file. */
export async function readAttachment(
  chatId: string,
  name: string
): Promise<ArrayBuffer> {
  assertDesktop()
  const args = { chatId, name }
  const bytes = await invoke<unknown>("read_attachment", args).catch(rethrow)
  return z.instanceof(ArrayBuffer).parse(bytes)
}

/** Deletes the chat's copy of a file. The original stays where it is. */
export async function deleteAttachment(
  chatId: string,
  name: string
): Promise<void> {
  await call("delete_attachment", { chatId, name })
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
  otherFolders: string[],
  diffs: readonly FileDiff[]
): Promise<void> {
  await invoke("undo_changes", { chatId, folder, otherFolders, diffs }).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
}

/** Finds the file an agent names, when exactly one of the chat's fits. */
export async function findFile(
  chatId: string,
  folder: string | undefined,
  otherFolders: string[],
  path: string
): Promise<string | null> {
  const found = await invoke("find_file", {
    chatId,
    folder,
    otherFolders,
    path,
  })
  return z.string().nullable().parse(found)
}

/**
 * Finds a video a reply shows and lets the window stream it. Returns its
 * address, or throws why it can't be shown.
 */
export async function videoFile(
  chatId: string,
  folder: string | undefined,
  otherFolders: string[],
  path: string
): Promise<string> {
  const found = await invoke("video_file", {
    chatId,
    folder,
    otherFolders,
    path,
  }).catch(rethrow)
  return convertFileSrc(z.string().parse(found))
}

/** Shows a file of the chat's folders in the system's file manager. */
export async function showFile(
  chatId: string,
  folder: string | undefined,
  otherFolders: string[],
  path: string
): Promise<void> {
  await invoke("show_file", { chatId, folder, otherFolders, path }).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
}
