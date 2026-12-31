import { z } from "zod"

import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import { errorMessage } from "@/lib/errors"
import { queryClient } from "@/lib/query-client"
import { requireFolder } from "@/lib/remote/folders"
import { liveStream } from "@/lib/remote/live-stream"
import { iso } from "@/lib/remote/names"
import { type RemoteStream, RpcFailure } from "@/lib/remote/rpc"
import { allChats, getHost } from "@/lib/remote/world"
import { findGroup, type Pane } from "@/lib/terminal/groups"
import {
  fetchOwnTerminals,
  lastListed,
  refreshSoon,
  terminalsQuery,
} from "@/lib/terminal/queries"
import {
  adoptTerminal,
  closeTerminal,
  dropTerminal,
  useTerminalStore,
} from "@/lib/terminal/store"
import {
  followedTerminalSchema,
  type TerminalPlace,
  type TerminalTail,
  type terminalAttachSchema,
  terminalNewsSchema,
  type terminalOpenSchema,
  terminalTailSchema,
  type terminalWriteSchema,
} from "@/models/remote-terminal"

/** What an app keeps of a terminal, so more would only slow it down. */
const HISTORY_BYTES = 512 * 1024
const DEFAULT_SIZE = { cols: 80, rows: 24 }
/** How often what runs in the terminals is looked at for the apps. */
const LOOK_EVERY_MS = 10_000
/** Lets the terminal's own view say how it ended first. */
const DROP_AFTER_MS = 500
const PASTE_END = "\x1b[201~"

type Row = Record<string, unknown>
type Size = { cols: number; rows: number }

/** What an app calls a terminal goes in rcode's id for it, after its chat. */
const MARK = "~"

/** The views each connection has open, by terminal, to size the right one. */
export type Views = Map<string, string>

const news = new Map<string, Set<() => void>>()
const reopenings = new Map<string, Set<() => void>>()
/** The ones that ended since rcode started, which don't come back alone. */
const ended = new Set<string>()
const closedByHand = new Set<string>()
/** The ones being closed, until their shell is gone. */
const leaving = new Map<string, { gone: Promise<void>; finish: () => void }>()
/** Longer than a shell gets before it's killed. */
const LEAVE_MS = 3000

/** An app can use the id of a terminal again as soon as it closed it. */
function leave(id: string): void {
  if (leaving.has(id)) return
  const { promise, resolve } = Promise.withResolvers<void>()
  const finish = () => {
    clearTimeout(timer)
    leaving.delete(id)
    resolve()
  }
  const timer = setTimeout(finish, LEAVE_MS)
  leaving.set(id, { gone: promise, finish })
}

function listen(
  listeners: Map<string, Set<() => void>>,
  id: string,
  onEvent: () => void
): () => void {
  const all = listeners.get(id) ?? new Set()
  all.add(onEvent)
  listeners.set(id, all)
  return () => {
    all.delete(onEvent)
    if (!all.size && listeners.get(id) === all) listeners.delete(id)
  }
}

function tell(listeners: Map<string, Set<() => void>>, id: string): void {
  for (const run of [...(listeners.get(id) ?? [])]) run()
}

function panesOf(scope: string): Pane[] {
  return useTerminalStore
    .getState()
    .groups.flatMap((group) => (group.scope === scope ? group.panes : []))
}

/** Finds rcode's id of a terminal: one of its own, or the app's. */
export function toPaneId({ threadId, terminalId }: TerminalPlace): string {
  const isOwn = panesOf(threadId).some(({ id }) => id === terminalId)
  // rcode tells its own terminals from others by a colon.
  return isOwn
    ? terminalId
    : `${threadId}${MARK}${encodeURIComponent(terminalId)}`
}

/** What apps call one of rcode's terminals. */
export function toTerminalId(scope: string, paneId: string): string {
  const start = `${scope}${MARK}`
  return paneId.startsWith(start)
    ? decodeURIComponent(paneId.slice(start.length))
    : paneId
}

/** Whether apps may reach it: rcode's other terminals aren't in a chat. */
function isChat(id: string): boolean {
  return allChats().some((chat) => chat.id === id)
}

function isOpen(id: string): boolean {
  return findGroup(useTerminalStore.getState(), id) !== undefined
}

function missing(place: TerminalPlace): RpcFailure {
  const { threadId, terminalId } = place
  return new RpcFailure({
    _tag: "TerminalSessionLookupError",
    threadId,
    terminalId,
    message: "This terminal is closed.",
  })
}

function notRunning(place: TerminalPlace): RpcFailure {
  const { threadId, terminalId } = place
  return new RpcFailure({
    _tag: "TerminalNotRunningError",
    threadId,
    terminalId,
    message: "This terminal is closed.",
  })
}

/** The checkout a terminal is in, when it isn't the project's own. */
function worktreeOf(threadId: string, folder: string): string | null {
  const chat = allChats().find(({ id }) => id === threadId)
  return chat?.worktree === folder ? folder : null
}

function labelOf(id: string): string {
  const pane = findGroup(useTerminalStore.getState(), id)?.panes.find(
    (one) => one.id === id
  )
  const command = lastListed(id)?.command?.trim()
  return (command || `Terminal ${pane?.number ?? 1}`).slice(0, 128)
}

const opening = new Map<string, Promise<void>>()

/** Starts a terminal in its chat, or finds the one that is open there. */
async function ensureOpen(
  place: TerminalPlace,
  cwd: string,
  size: Partial<Size>
): Promise<string> {
  const { threadId } = place
  if (!isChat(threadId)) throw missing(place)
  const id = toPaneId(place)
  const folder = await requireFolder(cwd)
  // Opening and attaching arrive together, and only one may start it.
  let start = opening.get(id)
  if (!start) {
    const launch = () =>
      callDesktop(
        "start_terminal",
        { id, scope: threadId, folder, ...DEFAULT_SIZE, ...size },
        z.boolean()
      )
    // It would find the shell that is about to end.
    const last = leaving.get(id)
    start = (last ? last.gone.then(launch) : launch())
      .catch(() => {
        throw new RpcFailure({
          _tag: "TerminalCwdNotFoundError",
          cwd,
          message: "The terminal’s folder doesn’t exist anymore.",
        })
      })
      .then((isNew) => {
        ended.delete(id)
        closedByHand.delete(id)
        adoptTerminal(id, threadId, folder)
        refreshSoon()
        if (isNew) tell(reopenings, id)
      })
      .finally(() => opening.delete(id))
    opening.set(id, start)
  }
  await start
  return id
}

function toSnapshot(
  place: TerminalPlace,
  id: string,
  { pid, folder }: { pid: number; folder: string },
  tail: TerminalTail,
  generation: string
): Row {
  const { threadId, terminalId } = place
  const hasEnded = tail.exitCode !== null
  return {
    threadId,
    terminalId,
    cwd: folder,
    worktreePath: worktreeOf(threadId, folder),
    status: hasEnded ? "exited" : "running",
    pid: hasEnded || pid < 1 ? null : pid,
    history: tail.data,
    exitCode: tail.exitCode,
    exitSignal: null,
    label: labelOf(id),
    updatedAt: iso(Date.now()),
    sequence: tail.sequence,
    sessionGeneration: generation,
    cols: tail.cols,
    rows: tail.rows,
  }
}

function follow(id: string, viewer: string, size?: Partial<Size>) {
  return callDesktop(
    "follow_terminal",
    { id, viewer, cols: size?.cols ?? null, rows: size?.rows ?? null },
    followedTerminalSchema
  )
}

function readTail(viewer: string, after: number | null, most: number) {
  return callDesktop(
    "tail_terminal",
    { viewer, after, most },
    terminalTailSchema
  )
}

async function unfollow(viewer: string): Promise<void> {
  await callDesktop("unfollow_terminal", { viewer }, z.null()).catch(
    () => undefined
  )
}

export async function openTerminalFor(
  input: z.infer<typeof terminalOpenSchema>
): Promise<Row> {
  const { cwd, cols, rows } = input
  const size = { ...(cols && { cols }), ...(rows && { rows }) }
  const id = await ensureOpen(input, cwd, size)
  const viewer = crypto.randomUUID()
  try {
    // Without a size of its own, looking doesn't change anyone else's.
    const info = await follow(id, viewer)
    const tail = await readTail(viewer, null, HISTORY_BYTES)
    return toSnapshot(input, id, info, tail, viewer)
  } finally {
    await unfollow(viewer)
  }
}

/** Follows what a terminal writes, starting it first when it's asked to. */
export function terminalStream(
  input: z.infer<typeof terminalAttachSchema>,
  views: Views,
  isWatching = false
): RemoteStream {
  const { threadId, terminalId, cwd, cols, rows, resume } = input
  const most = Math.min(input.maxHistoryBytes ?? HISTORY_BYTES, HISTORY_BYTES)
  const size = { ...(cols && { cols }), ...(rows && { rows }) }
  return liveStream(async ({ emit, taken, signal }) => {
    if (!isChat(threadId)) throw missing(input)
    const base = { threadId, terminalId }
    let id = toPaneId(input)
    if (!isOpen(id)) {
      if (isWatching || !cwd) throw missing(input)
      if (resume && ended.has(id)) {
        emit({ type: "closed", ...base })
        return
      }
      id = await ensureOpen(input, cwd, size)
    } else if (!isWatching && cwd) {
      // Its tab can be there before its shell was ever started.
      id = await ensureOpen(input, cwd, size)
    }

    for (let isFirst = true; !signal.aborted; isFirst = false) {
      const viewer = crypto.randomUUID()
      const reopened = new Promise<void>((resolve) => {
        const stop = listen(reopenings, id, resolve)
        signal.addEventListener("abort", () => {
          stop()
          resolve()
        })
      })
      let info: z.infer<typeof followedTerminalSchema>
      try {
        info = await follow(id, viewer, isWatching ? undefined : size)
      } catch {
        throw missing(input)
      }
      if (!isWatching) views.set(id, viewer)
      try {
        await followOne(viewer, info, isFirst)
      } finally {
        if (views.get(id) === viewer) views.delete(id)
        await unfollow(viewer)
      }
      // The app stays, since the same one can be started again.
      await reopened
    }

    async function followOne(
      viewer: string,
      info: z.infer<typeof followedTerminalSchema>,
      isFirst: boolean
    ): Promise<void> {
      let hasNews = true
      let wake: () => void = () => undefined
      const onNews = () => {
        hasNews = true
        wake()
      }
      const stopListening = listen(news, id, onNews)
      signal.addEventListener("abort", onNews)
      try {
        let last: TerminalTail | undefined
        while (!signal.aborted) {
          if (!hasNews) {
            await new Promise<void>((resolve) => {
              wake = resolve
            })
            continue
          }
          hasNews = false
          const tail = await readTail(viewer, last?.sequence ?? null, most)
          const wasCleared = last !== undefined && tail.clears !== last.clears
          if (!last || (tail.isWhole && !wasCleared)) {
            const type = last || isFirst ? "snapshot" : "restarted"
            const snapshot = toSnapshot(input, id, info, tail, viewer)
            // Its end is told apart, after what it wrote.
            emit({
              type,
              ...(type === "restarted" && base),
              snapshot: { ...snapshot, status: "running", exitCode: null },
            })
          } else {
            if (wasCleared) emit({ type: "cleared", ...base })
            if (tail.data) {
              const { data, sequence } = tail
              emit({ type: "output", ...base, sequence, data })
            }
            if (tail.cols !== last.cols || tail.rows !== last.rows) {
              emit({
                type: "activity",
                ...base,
                hasRunningSubprocess: !!lastListed(id)?.command,
                label: labelOf(id),
                cols: tail.cols,
                rows: tail.rows,
              })
            }
          }
          last = tail
          if (tail.exitCode !== null) {
            emit(
              closedByHand.has(id)
                ? { type: "closed", ...base }
                : {
                    type: "exited",
                    ...base,
                    exitCode: tail.exitCode,
                    exitSignal: null,
                  }
            )
            return
          }
          await taken()
        }
      } finally {
        stopListening()
        signal.removeEventListener("abort", onNews)
      }
    }
  })
}

const writing = new Map<string, Promise<void>>()

/** Types in a terminal. Pieces go one after another, in the order they came. */
export function writeTerminal(
  input: z.infer<typeof terminalWriteSchema>,
  views: Views
): Promise<void> {
  const id = toPaneId(input)
  if (!isChat(input.threadId) || !isOpen(id)) throw notRunning(input)
  // A paste that is cut short still has to be closed.
  const data = input.bracketedPaste === "abort" ? PASTE_END : input.data
  const before = writing.get(id) ?? Promise.resolve()
  const written = before
    .catch(() => undefined)
    .then(async () => {
      if (!data) return
      try {
        await callDesktop(
          "write_terminal",
          {
            id,
            data,
            isBinary: input.binary ?? false,
            // Only one of the terminals that show it may answer for all.
            answersFor: input.reply ? (views.get(id) ?? "") : null,
          },
          z.null()
        )
      } catch {
        throw notRunning(input)
      }
      if (data.includes("\r") || data.includes("\x03")) refreshSoon()
    })
    .finally(() => {
      if (writing.get(id) === written) writing.delete(id)
    })
  writing.set(id, written)
  return written
}

/** Sizes the app's own view. The smallest one decides, so all can show it. */
export async function resizeTerminal(
  place: TerminalPlace & Size,
  views: Views
): Promise<void> {
  const viewer = views.get(toPaneId(place))
  if (!viewer) return
  const { cols, rows } = place
  await callDesktop("resize_followed", { viewer, cols, rows }, z.null())
}

export async function clearTerminal(place: TerminalPlace): Promise<void> {
  const id = toPaneId(place)
  if (!isChat(place.threadId) || !isOpen(id)) throw missing(place)
  await callDesktop("clear_terminal", { id }, z.null()).catch(
    (error: unknown) => {
      console.warn("Couldn't clear a terminal.", errorMessage(error))
      throw missing(place)
    }
  )
}

/** Closes one of a chat's terminals, or all of them. */
export function closeTerminalFor({
  threadId,
  terminalId,
}: {
  threadId: string
  terminalId?: string
}): void {
  if (!isChat(threadId)) return
  const panes = panesOf(threadId).map(({ id }) => id)
  const wanted = terminalId ? toPaneId({ threadId, terminalId }) : undefined
  for (const id of panes) {
    if (wanted && id !== wanted) continue
    closedByHand.add(id)
    ended.add(id)
    leave(id)
    closeTerminal(id)
  }
}

const seenAt = new Map<string, number>()

/** The terminals of every chat, as apps list them. */
export function listForApps(): Row[] {
  const chats = new Map(allChats().map((chat) => [chat.id, chat]))
  const { home } = getHost()
  return useTerminalStore.getState().groups.flatMap(({ scope, panes }) => {
    if (!chats.has(scope)) return []
    // One that ended stays here a moment, for its own view to say how.
    const open = panes.filter(({ id }) => !ended.has(id))
    return open.map(({ id, folder = home }) => {
      const listed = lastListed(id)
      const at = listed?.startedAt ?? seenAt.get(id) ?? Date.now()
      seenAt.set(id, at)
      return {
        threadId: scope,
        terminalId: toTerminalId(scope, id),
        cwd: folder,
        worktreePath: worktreeOf(scope, folder),
        status: "running",
        pid: listed && listed.pid > 0 ? listed.pid : null,
        exitCode: null,
        exitSignal: null,
        hasRunningSubprocess: !!listed?.command,
        label: labelOf(id),
        updatedAt: iso(at),
      }
    })
  })
}

/** Follows which terminals are open, and what runs in them. */
export function terminalListStream(): RemoteStream {
  let sent: Map<string, string> | undefined
  let stops: (() => void)[] = []
  const key = ({ threadId, terminalId }: Row) =>
    JSON.stringify([threadId, terminalId])
  return {
    start: (touch) => {
      const look = () => {
        if (listForApps().length) {
          void fetchOwnTerminals().catch(() => undefined)
        }
      }
      const timer = setInterval(look, LOOK_EVERY_MS)
      look()
      stops = [
        useTerminalStore.subscribe(({ groups }, before) => {
          if (groups !== before.groups) touch()
        }),
        queryClient.getQueryCache().subscribe(({ type, query }) => {
          if (
            type === "updated" &&
            query.queryKey[0] === terminalsQuery.queryKey[0]
          )
            touch()
        }),
        () => clearInterval(timer),
      ]
    },
    pull: () => {
      const all = listForApps()
      const next = new Map(all.map((one) => [key(one), JSON.stringify(one)]))
      const before = sent
      sent = next
      if (!before) return [{ type: "snapshot", terminals: all }]
      return [
        ...[...before.keys()].flatMap((id) => {
          if (next.has(id)) return []
          const [threadId, terminalId] = JSON.parse(id) as [string, string]
          return [{ type: "remove", threadId, terminalId }]
        }),
        ...all.flatMap((terminal) =>
          before.get(key(terminal)) === next.get(key(terminal))
            ? []
            : [{ type: "upsert", terminal }]
        ),
      ]
    },
    close: () => {
      for (const stop of stops) stop()
      stops = []
    },
  }
}

/** Hears from the shells, so what they write reaches the apps at once. */
export async function startTerminalNews(): Promise<void> {
  await Promise.all([
    onDesktopEvent("terminal-news", terminalNewsSchema, ({ id }) =>
      tell(news, id)
    ).ready,
    onDesktopEvent("terminal-ended", terminalNewsSchema, ({ id }) => {
      ended.add(id)
      seenAt.delete(id)
      leaving.get(id)?.finish()
      // One that nothing here ever showed has no view that takes it out.
      setTimeout(() => {
        if (ended.has(id)) dropTerminal(id)
      }, DROP_AFTER_MS)
    }).ready,
  ])
}
