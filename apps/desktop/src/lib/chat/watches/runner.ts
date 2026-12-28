import { z } from "zod"
import { sendPrompt, useChatStore } from "@/lib/chat/store"
import {
  evaluate,
  type Finding,
  toEndMessage,
  toMessage,
} from "@/lib/chat/watches/evaluate"
import {
  describeSubject,
  findReplyWatches,
  formatMinutes,
  interval,
  normalize,
} from "@/lib/chat/watches/spec"
import {
  activeWatches,
  approveWatch,
  brokenWatch,
  createWatch,
  endWatch,
  isActive,
  MAX_ACTIVE,
  MAX_ERRORS,
  retryDelay,
} from "@/lib/chat/watches/state"
import { callDesktop } from "@/lib/desktop"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ChatTurn, Conversation, Prompt } from "@/models/chat"
import {
  type Watch,
  type WatchSnapshot,
  type WatchSpec,
  watchSnapshotSchema,
} from "@/models/watch"

/** The next look of each watch, by its id. */
const timers = new Map<string, ReturnType<typeof setTimeout>>()
/** Watches whose look hasn't come back yet. */
const looking = new Set<string>()
let isStarted = false

/**
 * Starts the watches agents ask for at the end of their replies, looks at
 * each one when it's due, and wakes the agent when something changed.
 */
export function startWatches(): void {
  if (isStarted) return
  isStarted = true
  useChatStore.subscribe((state, before) => {
    if (state.chats === before.chats) return
    for (const [chatId, chat] of Object.entries(state.chats)) {
      const was = before.chats[chatId]
      if (chat === was) continue
      const last = chat.turns.at(-1)
      const wasLast = was?.turns.at(-1)
      if (
        last &&
        // The computer that does the work watches for it too.
        !chat.away &&
        last.status !== "running" &&
        wasLast?.id === last.id &&
        wasLast.status === "running"
      ) {
        void adopt(chatId, last)
      }
      if (chat.archivedAt && !was?.archivedAt) {
        queueMicrotask(() => stopWatches(chatId))
      }
      plan(chat)
    }
    for (const [chatId, chat] of Object.entries(before.chats)) {
      if (state.chats[chatId]) continue
      for (const watch of chat.watches ?? []) cancel(watch.id)
    }
  })
  for (const chat of Object.values(useChatStore.getState().chats)) plan(chat)
}

function getChat(chatId: string): Conversation | undefined {
  return useChatStore.getState().chats[chatId]
}

function changeWatches(
  chatId: string,
  change: (watches: Watch[]) => Watch[]
): void {
  useChatStore.setState(({ chats }) => {
    const chat = chats[chatId]
    if (!chat) return {}
    const watches = change(chat.watches ?? [])
    return watches === chat.watches
      ? {}
      : { chats: { ...chats, [chatId]: { ...chat, watches } } }
  })
}

function changeWatch(
  chatId: string,
  watchId: string,
  change: (watch: Watch) => Watch
): void {
  changeWatches(chatId, (watches) =>
    watches.map((watch) => (watch.id === watchId ? change(watch) : watch))
  )
}

/** Keeps one timer for each watch that is watching, and none for the rest. */
function plan(chat: Conversation): void {
  for (const watch of chat.watches ?? []) {
    const isDue = watch.status === "watching" && !chat.archivedAt
    if (!isDue) {
      cancel(watch.id)
      continue
    }
    if (timers.has(watch.id) || looking.has(watch.id)) continue
    const wait = Math.max(0, (watch.nextAt ?? 0) - Date.now())
    timers.set(
      watch.id,
      setTimeout(() => void look(chat.id, watch.id), wait)
    )
  }
}

function cancel(watchId: string): void {
  clearTimeout(timers.get(watchId))
  timers.delete(watchId)
}

/** Starts the watches a reply asked for. */
async function adopt(chatId: string, turn: ChatTurn): Promise<void> {
  const blocks = findReplyWatches(turn.parts)
  if (!blocks.length) return
  const access = lastPrompt(getChat(chatId))?.access ?? "ask"
  const created: Watch[] = []
  const broken: string[] = []
  for (const block of blocks) {
    const chat = getChat(chatId)
    if (!chat) return
    const known = chat.watches?.some(
      ({ turnId, source }) =>
        turnId === turn.id && source === normalize(block.source)
    )
    if (known) continue
    const now = Date.now()
    if ("error" in block) {
      created.push(brokenWatch(turn.id, block.source, block.error, now))
      broken.push(block.error)
      continue
    }
    if (
      activeWatches(chat).length + created.filter(isActive).length >=
      MAX_ACTIVE
    ) {
      const reason = `A chat can watch ${MAX_ACTIVE} things at once.`
      created.push(brokenWatch(turn.id, block.source, reason, now))
      broken.push(reason)
      continue
    }
    const reason =
      block.spec.kind === "command"
        ? await approvalReason(chat, block.spec, access)
        : undefined
    created.push(createWatch(turn.id, block.source, block.spec, now, reason))
  }
  if (created.length)
    changeWatches(chatId, (watches) => [...watches, ...created])
  if (broken.length) {
    wakeAgent(
      chatId,
      {
        id: created.find(({ status }) => status === "failed")?.id ?? "",
        kind: "invalid",
        subject: "Watch",
        title: "Couldn't start a watch",
        at: Date.now(),
      },
      `[Watch update] I couldn't start a watch: ${broken.join(" ")} Fix the rcode-watch block and send it again.`
    )
  }
}

/**
 * Why a command must be allowed before it repeats. Full access allows what
 * it would allow the agent itself, and the rest always ask.
 */
async function approvalReason(
  chat: Conversation,
  spec: Extract<WatchSpec, { kind: "command" }>,
  access: Prompt["access"]
): Promise<string | undefined> {
  const folder = workFolder(chat)
  const folders = folder
    ? [
        folder,
        ...otherFolders(useProjectStore.getState().projects, chat.folder),
      ]
    : []
  const risk = await callDesktop(
    "watch_command_risk",
    { command: spec.command, folders },
    z.string().nullable()
  ).catch(() => "rcode couldn't tell what this command does.")
  if (risk) return risk
  if (access === "full") return undefined
  return `It runs every ${formatMinutes(spec.every / 60)} until it ${spec.until === "change" ? "changes" : spec.until === "success" ? "passes" : "fails"}.`
}

/** Looks at a watch once, and plans the next look. */
async function look(chatId: string, watchId: string): Promise<void> {
  timers.delete(watchId)
  const chat = getChat(chatId)
  const watch = chat?.watches?.find(({ id }) => id === watchId)
  const spec = watch?.spec
  if (!chat || !watch || !spec || watch.status !== "watching") return
  const now = Date.now()
  if (spec.kind === "timer") {
    const at = watch.createdAt + spec.after * 60_000
    if (now < at) {
      changeWatch(chatId, watchId, (watch) => ({ ...watch, nextAt: at }))
      return
    }
    const title = `${formatMinutes(spec.after)} passed`
    report(chatId, watch, { title, details: [], isFinal: true })
    return
  }
  if (now >= watch.until) {
    giveUp(chatId, watch, "expired")
    return
  }
  looking.add(watchId)
  try {
    const snapshot = await readSnapshot(spec, workFolder(chat))
    const current = getChat(chatId)?.watches?.find(({ id }) => id === watchId)
    if (current?.status !== "watching") return
    const finding = evaluate(spec, current.snapshot, snapshot)
    changeWatch(chatId, watchId, (watch) => ({
      ...watch,
      snapshot,
      checkedAt: Date.now(),
      nextAt: Date.now() + interval(spec),
      errors: 0,
      error: undefined,
    }))
    if (finding) report(chatId, { ...current, snapshot }, finding)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const current = getChat(chatId)?.watches?.find(({ id }) => id === watchId)
    if (current?.status !== "watching") return
    const errors = current.errors + 1
    if (errors >= MAX_ERRORS) {
      giveUp(chatId, { ...current, error: message }, "failed")
    } else {
      changeWatch(chatId, watchId, (watch) => ({
        ...watch,
        errors,
        error: message,
        checkedAt: Date.now(),
        nextAt: Date.now() + retryDelay(interval(spec), errors),
      }))
    }
  } finally {
    looking.delete(watchId)
    const latest = getChat(chatId)
    if (latest) plan(latest)
  }
}

function readSnapshot(
  spec: Exclude<WatchSpec, { kind: "timer" }>,
  folder: string | undefined
): Promise<WatchSnapshot> {
  return callDesktop(
    "watch_snapshot",
    { target: toTarget(spec), folder: folder ?? null },
    watchSnapshotSchema
  )
}

/** What the desktop side reads, and nothing the agent added. */
export function toTarget(
  spec: Exclude<WatchSpec, { kind: "timer" }>
): Record<string, unknown> {
  switch (spec.kind) {
    case "pullRequest":
      return { kind: spec.kind, pr: String(spec.pr), host: spec.host ?? null }
    case "checks":
      return { kind: spec.kind, ref: spec.ref, host: spec.host ?? null }
    case "command":
      return { kind: spec.kind, command: spec.command }
    case "file":
      return { kind: spec.kind, path: spec.path, text: spec.text ?? null }
    case "process":
      return { kind: spec.kind, pid: spec.pid }
    case "url":
      return { kind: spec.kind, url: spec.url }
  }
}

/** Notes what a watch found and tells the agent. */
function report(chatId: string, watch: Watch, finding: Finding): void {
  const spec = watch.spec
  if (!spec) return
  const now = Date.now()
  changeWatch(chatId, watch.id, (current) => {
    const events = [...current.events, { at: now, title: finding.title }]
    return finding.isFinal
      ? endWatch({ ...current, events }, "done", now)
      : { ...current, events }
  })
  wakeAgent(
    chatId,
    {
      id: watch.id,
      kind: spec.kind,
      subject: describeSubject(spec),
      title: finding.title,
      at: now,
    },
    toMessage(
      spec,
      finding,
      watch.snapshot?.kind === "pullRequest" ? watch.snapshot.url : undefined
    )
  )
}

function giveUp(chatId: string, watch: Watch, why: "expired" | "failed"): void {
  const spec = watch.spec
  if (!spec) return
  const now = Date.now()
  const { title, text } = toEndMessage(spec, why, watch.error)
  changeWatch(chatId, watch.id, (current) =>
    endWatch(
      {
        ...current,
        error: watch.error,
        events: [...current.events, { at: now, title }],
      },
      why,
      now
    )
  )
  wakeAgent(
    chatId,
    {
      id: watch.id,
      kind: spec.kind,
      subject: describeSubject(spec),
      title,
      at: now,
    },
    text
  )
}

function lastPrompt(chat: Conversation | undefined): Prompt | undefined {
  return chat?.turns.findLast(({ prompt }) => prompt)?.prompt
}

/**
 * Wakes the agent with the choices of the last message. One that works gets
 * it when it's done, so a watch never interrupts it. Returns whether there
 * was a chat to wake. One that moved is woken where it went on.
 */
export function wakeAgent(
  chatId: string,
  origin: Prompt["watch"],
  text: string
): boolean {
  const chat = getChat(chatId)
  const base = lastPrompt(chat)
  if (!chat || !base || chat.archivedAt || chat.movedTo) return false
  sendPrompt(
    chatId,
    chat.folder,
    {
      id: crypto.randomUUID(),
      text,
      attachments: [],
      model: base.model,
      effort: base.effort,
      access: base.access,
      watch: origin,
    },
    "queue"
  )
  return true
}

/** Lets a command the agent wants to repeat run. */
export function allowWatch(chatId: string, watchId: string): void {
  changeWatch(chatId, watchId, (watch) => approveWatch(watch, Date.now()))
}

/** Ends a watch without telling the agent. */
export function stopWatch(chatId: string, watchId: string): void {
  cancel(watchId)
  changeWatch(chatId, watchId, (watch) =>
    isActive(watch) ? endWatch(watch, "stopped", Date.now()) : watch
  )
}

export function stopWatches(chatId: string): void {
  for (const watch of activeWatches(getChat(chatId) ?? {})) {
    stopWatch(chatId, watch.id)
  }
}

/** Looks again right away, instead of when it's due. */
export function checkNow(chatId: string, watchId: string): void {
  if (looking.has(watchId)) return
  cancel(watchId)
  void look(chatId, watchId)
}
