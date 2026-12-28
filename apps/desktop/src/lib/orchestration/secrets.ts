import { z } from "zod"

import { applyEvents } from "@/lib/chat/events"
import { useChatStore } from "@/lib/chat/store"
import { wakeAgent } from "@/lib/chat/watches/runner"
import { awayAgent } from "@/lib/computers/away"
import { callDesktop } from "@/lib/desktop"
import { projectOf } from "@/lib/orchestration/tool"
import { onePasswordAccount } from "@/lib/secrets/one-password"
import type { AgentId, Conversation } from "@/models/chat"
import type { SecretDelivery, SecretRequest } from "@/models/secret"

/** How long a call waits for the person, unless the agent says. */
export const DEFAULT_PATIENCE_MS = 10 * 60 * 1000
/** The longest an agent can ask for. rcode's server lets it wait a little more. */
export const MAX_PATIENCE_MS = 60 * 60 * 1000
/** How long a call waits for an ACP CLI, which gives up after about a minute
 * and has no way to be told otherwise. */
const SHORT_PATIENCE_MS = 45_000
const SWEEP_EVERY_MS = 60 * 60 * 1000

/** The CLIs that are told to wait as long as rcode's own tools take. */
const patientAgents: ReadonlySet<AgentId> = new Set(["claude", "openai"])

/**
 * How long a call of an agent waits before the card goes on without it: what
 * it asked for, up to an hour, when its CLI waits that long, and 45 seconds
 * when it doesn't.
 */
export function patienceOf(agent: AgentId | undefined, asked?: number): number {
  if (!agent || !patientAgents.has(agent)) return SHORT_PATIENCE_MS
  return Math.min(asked ?? DEFAULT_PATIENCE_MS, MAX_PATIENCE_MS)
}

/** What the agent reads, which never has what was typed. */
export type Outcome = {
  status: "saved" | "declined" | "cancelled" | "waiting"
  file?: string
  files?: Record<string, string>
  secretRef?: string
  note: string
}

/** What the person gave for one value: the value, or where 1Password has it. */
export type SecretSource = string | { reference: string }

const notes = {
  saved:
    'Read it only inside the command that needs it, such as "$(cat "<file>")" with the path quoted, and never print it. It is deleted after 24 hours.',
  savedRef:
    "Pass it as `secretRef` to the one rcode tool that needs it, such as update_mcp_server. It works once, in this chat or another of its project, for 24 hours.",
  declined:
    "The person chose not to give it. Don't ask for it in the chat or another way: say what can't be done without it, and go on.",
  cancelled:
    "The card closed with the reply. Ask again only if it's still needed.",
  waiting:
    "The card stays open for the person. You're woken when they answer it. Don't ask again or wait: go on with other work, or end your reply.",
} satisfies Record<Outcome["status"] | "savedRef", string>

/** How the cards that closed here ended, for the apps that showed them. */
const outcomes = new Map<string, "saved" | "declined">()
const MOST_OUTCOMES = 200

/**
 * How a card that closed ended: saved, declined, or cancelled with its reply
 * when it wasn't answered here.
 */
export function secretOutcome(id: string): "saved" | "declined" | "cancelled" {
  return outcomes.get(id) ?? "cancelled"
}

function noteOutcome(id: string, outcome: "saved" | "declined"): void {
  outcomes.set(id, outcome)
  for (const known of outcomes.keys()) {
    if (outcomes.size <= MOST_OUTCOMES) break
    outcomes.delete(known)
  }
}

/** The calls that wait for a card, by its id. */
const calls = new Map<string, (outcome: Outcome) => void>()

function getChat(chatId: string): Conversation | undefined {
  return useChatStore.getState().chats[chatId]
}

function update(
  chatId: string,
  change: (chat: Conversation) => Conversation
): void {
  useChatStore.setState(({ chats }) => {
    const chat = chats[chatId]
    return chat ? { chats: { ...chats, [chatId]: change(chat) } } : {}
  })
}

function isOpen(chatId: string, id: string): boolean {
  return Boolean(getChat(chatId)?.requests.some((asked) => asked.id === id))
}

/**
 * Shows a card that asks the person for a secret, and waits `patience` ms for
 * it, or until `signal` says the agent stopped waiting. After that the card
 * stays, and answering it wakes the agent.
 */
export function requestSecret(
  chatId: string,
  asked: Omit<SecretRequest, "type" | "id">,
  patience: number,
  signal?: AbortSignal
): Promise<Outcome> {
  const chat = getChat(chatId)
  const last = chat?.turns.at(-1)
  if (last?.id !== asked.turnId || last.status !== "running") {
    throw new Error("Only a reply in progress can ask for a secret.")
  }
  // The same call comes again when another page takes the chats over.
  const known = chat?.requests.find(
    (request) => request.type === "secret" && isSame(request, asked)
  )
  const id = known?.id ?? crypto.randomUUID()
  if (!known) {
    update(chatId, (chat) => ({
      ...chat,
      requests: [...chat.requests, { ...asked, type: "secret", id }],
    }))
  }
  if (signal?.aborted) {
    return Promise.resolve({ status: "waiting", note: notes.waiting })
  }
  return new Promise((resolve) => {
    const finish = (outcome: Outcome) => {
      clearTimeout(timer)
      unsubscribe()
      signal?.removeEventListener("abort", wait)
      if (calls.get(id) === finish) calls.delete(id)
      resolve(outcome)
    }
    const wait = () => finish({ status: "waiting", note: notes.waiting })
    const timer = setTimeout(wait, patience)
    // Nobody would read the answer, so it wakes the agent instead.
    signal?.addEventListener("abort", wait)
    const unsubscribe = useChatStore.subscribe(() => {
      if (isOpen(chatId, id)) return
      finish({ status: "cancelled", note: notes.cancelled })
    })
    calls.set(id, finish)
  })
}

function isSame(
  { type: _type, id: _id, ...request }: SecretRequest,
  asked: Omit<SecretRequest, "type" | "id">
): boolean {
  const { turnId, label, fields } = asked
  return (
    request.turnId === turnId &&
    request.label === label &&
    request.fields.map(({ name }) => name).join() ===
      fields.map(({ name }) => name).join()
  )
}

/** Who may use a secretRef: the chat that asked, or another of its project. */
function ownerOf(chatId: string): { chatId: string; projectId: string | null } {
  const folder = getChat(chatId)?.folder
  return { chatId, projectId: projectOf(folder)?.id ?? null }
}

/**
 * Keeps what the person gave, by name, in files or as one-use references,
 * and returns where each went. Values only go to Rust, which reads the
 * 1Password ones itself.
 */
export function saveSecrets(
  chatId: string,
  secrets: Record<string, SecretSource>,
  delivery: SecretDelivery = "file"
): Promise<Record<string, string>> {
  return callDesktop(
    "save_secrets",
    {
      secrets,
      delivery,
      owner: delivery === "secretRef" ? ownerOf(chatId) : null,
      account: onePasswordAccount() ?? null,
    },
    z.record(z.string(), z.string())
  )
}

/** What the agent reads once its secrets are kept. */
function savedOutcome(
  request: Pick<SecretRequest, "isSingle" | "delivery">,
  kept: Record<string, string>
): Outcome {
  const first = Object.values(kept)[0]
  if (request.delivery === "secretRef") {
    return { status: "saved", secretRef: first, note: notes.savedRef }
  }
  return {
    status: "saved",
    ...(request.isSingle ? { file: first } : { files: kept }),
    note: notes.saved,
  }
}

/**
 * Saves a secret the person already pasted in the chat, with no card.
 */
export async function savePastedSecret(
  chatId: string,
  value: string
): Promise<Outcome> {
  const kept = await saveSecrets(chatId, { value })
  return savedOutcome({ isSingle: true }, kept)
}

/**
 * Answers a card with what was given, by field, or declines it without. The
 * values only go to Rust, and the agent gets the paths or the reference.
 */
export async function answerSecret(
  chatId: string,
  request: SecretRequest,
  values?: Record<string, SecretSource>
): Promise<void> {
  const { id, label } = request
  // A task on another computer saves it there, as it answers permissions.
  const asked = getChat(chatId)
  if (asked?.away) {
    await awayAgent().answerSecret(asked, id, values ?? null)
    noteOutcome(id, values ? "saved" : "declined")
    update(chatId, (chat) => ({
      ...chat,
      requests: chat.requests.filter((request) => request.id !== id),
    }))
    return
  }
  const kept =
    values && (await saveSecrets(chatId, values, request.delivery ?? "file"))
  if (!isOpen(chatId, id)) {
    throw new Error("The agent that asked was stopped, so it can’t use this.")
  }
  const outcome: Outcome = kept
    ? savedOutcome(request, kept)
    : { status: "declined", note: notes.declined }
  const title = kept ? "Saved privately" : "Declined"
  noteOutcome(id, kept ? "saved" : "declined")
  // A CLI can give up on its call and end the reply before rcode notices.
  const last = getChat(chatId)?.turns.at(-1)
  const isHeard = last?.id === request.turnId && last.status === "running"
  const call = calls.get(id)
  if (call && isHeard) {
    call(outcome)
    const message = `${label} · ${title}`
    update(chatId, (chat) =>
      applyEvents(chat, [{ type: "notice", message }], Date.now())
    )
  } else {
    call?.({ status: "waiting", note: notes.waiting })
    // Before the card goes, so the chat is never seen as done in between.
    wakeAgent(
      chatId,
      { id, kind: "secret", subject: label, title, at: Date.now() },
      `[Secret · ${label}] ${title}. rcode sent this, not the person.\n\n${JSON.stringify(outcome, null, 2)}`
    )
  }
  update(chatId, (chat) => ({
    ...chat,
    requests: chat.requests.filter((asked) => asked.id !== id),
  }))
}

/** Deletes old secrets, now and every hour, until it's called off. */
export function startSecretSweep(): () => void {
  const sweep = () => {
    callDesktop("sweep_secrets", {}, z.null()).catch((error: unknown) =>
      console.warn("Couldn’t delete old secrets:", error)
    )
  }
  sweep()
  const timer = setInterval(sweep, SWEEP_EVERY_MS)
  return () => clearInterval(timer)
}
