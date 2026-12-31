import { convertFileSrc, isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { Channel } from "@/lib/host/channel"
import { invoke } from "@/lib/host/host"
import {
  type FileDiff,
  type SessionAnswer,
  type SessionEvent,
  type SessionSettings,
  sessionEventSchema,
  type TurnExtras,
} from "@/models/agents/session"
import type { AgentId } from "@/models/chat"

const eventsSchema = z.array(z.unknown())
const batchSchema = z.object({ seq: z.number(), events: eventsSchema })
const openSessionsSchema = z.object({
  run: z.string(),
  sessions: z.array(z.object({ chatId: z.string(), session: z.string() })),
})
const attachedSchema = z.object({ lastTurn: z.string().nullable() }).nullable()

export type OpenSessions = z.infer<typeof openSessionsSchema>
export type OpenSession = OpenSessions["sessions"][number]
/** `seq` numbers the batches of a session, to go on from one later. */
type OnEvents = (events: SessionEvent[], seq: number) => void

interface OpenOptions {
  chatId: string
  /** Names it, for a page that goes on with it later. */
  session?: string
  provider: AgentId
  /** Where the agent works. Without one it gets a folder of its own. */
  folder: string | undefined
  /** The chat whose own folder it works in without one, when not its own. */
  folderOf?: string
  /** The rest of its project's folders, where it may work too. */
  otherFolders: string[]
  settings: SessionSettings
  /** The conversation to go on with, from before a restart. */
  resume?: string
  /** Whether to list the files each turn changed. */
  followsChanges?: boolean
  /** Whether to predict what the person writes after each reply. */
  suggests?: boolean
  /**
   * Which of rcode's own tools it gets: all of them for a chat's agent, asking
   * for secrets and reading chats for a task's, only the first for a task from
   * another computer, and none for a session outside a chat.
   */
  tools?: ToolSet
  /** Whether it gets the MCP servers of Settings. */
  hasServers?: boolean
  onEvents: OnEvents
}

/**
 * Reads a batch of events. One that isn't understood is left out by itself, so
 * it can't take the end of a turn with it.
 */
export function parseEvents(batch: unknown): SessionEvent[] {
  const events = eventsSchema.safeParse(batch)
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
export type ToolSet = "none" | "secrets" | "task" | "all"

export async function openSession({
  chatId,
  session = crypto.randomUUID(),
  provider,
  folder,
  folderOf,
  otherFolders,
  settings,
  resume,
  followsChanges = true,
  suggests = false,
  tools = "none",
  hasServers = false,
  onEvents,
}: OpenOptions): Promise<void> {
  await call("open_session", {
    chatId,
    provider,
    folder: folder ?? null,
    folderOf: folderOf ?? null,
    otherFolders,
    settings,
    resume: resume ?? null,
    followChanges: followsChanges,
    suggest: suggests,
    tools,
    servers: hasServers,
    session,
    events: eventChannel(onEvents),
  })
}

function eventChannel(onEvents: OnEvents): Channel {
  return new Channel((message) => {
    const batch = batchSchema.safeParse(message)
    if (batch.success) onEvents(parseEvents(batch.data.events), batch.data.seq)
  })
}

/** The sessions that go on from the page before this one. `run` changes when
 * their process starts over, which ends them. */
export async function listSessions(): Promise<OpenSessions> {
  return openSessionsSchema.parse(await invoke("list_sessions"))
}

/**
 * Goes on with a session from the batch after `after`. Returns the last message
 * its agent got, or `null` when it can't be gone on with.
 */
export async function attachSession(
  { chatId, session }: OpenSession,
  after: number,
  onEvents: OnEvents
): Promise<{ lastTurn: string | null } | null> {
  const events = eventChannel(onEvents)
  const args = { chatId, session, after, events }
  return attachedSchema.parse(await invoke("attach_session", args))
}

/** Says that a session's events up to a batch are saved with its chat. */
export async function noteSessionSaved(
  { chatId, session }: OpenSession,
  seq: number
): Promise<void> {
  await call("note_session_saved", { chatId, session, seq })
}

/** Sends a message. The reply arrives through the session's events. */
export async function sendTurn(
  chatId: string,
  turnId: string,
  text: string,
  attachments: string[],
  settings: SessionSettings,
  suggest = false,
  { mentions = [], goal, command }: TurnExtras = {}
): Promise<void> {
  await call("send_turn", {
    chatId,
    turnId,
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

/** Copies a file to where the agent can read it, and returns its name there. */
export async function saveAttachment(
  chatId: string,
  file: File
): Promise<string> {
  assertDesktop()
  const bytes = new Uint8Array(await file.arrayBuffer())
  const headers = {
    "chat-id": chatId,
    "file-name": encodeURIComponent(file.name),
  }
  const name = await invoke("save_attachment", {}, { headers, bytes }).catch(
    rethrow
  )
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

const textFileSchema = z.object({
  /** Relative to the chat's folder, when it's inside. */
  path: z.string(),
  text: z.string(),
})

/** Reads a text file of the chat's folders. */
export async function readTextFile(
  chatId: string,
  folder: string | undefined,
  otherFolders: string[],
  path: string
): Promise<z.infer<typeof textFileSchema>> {
  const file = await invoke("text_file", {
    chatId,
    folder,
    otherFolders,
    path,
  }).catch(rethrow)
  return textFileSchema.parse(file)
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
