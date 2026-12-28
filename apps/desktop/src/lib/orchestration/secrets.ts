import { z } from "zod"

import { applyEvents } from "@/lib/chat/events"
import { useChatStore } from "@/lib/chat/store"
import { wakeAgent } from "@/lib/chat/watches/runner"
import { callDesktop } from "@/lib/desktop"
import type { AgentId, Conversation } from "@/models/chat"
import type { SecretRequest } from "@/models/secret"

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
type Outcome = {
  status: "saved" | "declined" | "cancelled" | "waiting"
  file?: string
  files?: Record<string, string>
  note: string
}

const notes = {
  saved:
    'Read it only inside the command that needs it, such as "$(cat "<file>")" with the path quoted, and never print it. It is deleted after 24 hours.',
  declined:
    "The person chose not to give it. Don't ask for it in the chat or another way: say what can't be done without it, and go on.",
  cancelled:
    "The card closed with the reply. Ask again only if it's still needed.",
  waiting:
    "The card stays open for the person. You're woken when they answer it. Don't ask again or wait: go on with other work, or end your reply.",
} satisfies Record<Outcome["status"], string>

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

/**
 * Answers a card with what was typed, by field, or declines it without. The
 * values only go to their files, and the agent gets the paths.
 */
export async function answerSecret(
  chatId: string,
  request: SecretRequest,
  values?: Record<string, string>
): Promise<void> {
  const { id, label, isSingle } = request
  const files =
    values &&
    (await callDesktop(
      "save_secrets",
      { secrets: values },
      z.record(z.string(), z.string())
    ))
  if (!isOpen(chatId, id)) {
    throw new Error("The agent that asked was stopped, so it can’t use this.")
  }
  const outcome: Outcome = files
    ? {
        status: "saved",
        ...(isSingle ? { file: Object.values(files)[0] } : { files }),
        note: notes.saved,
      }
    : { status: "declined", note: notes.declined }
  const title = files ? "Saved privately" : "Declined"
  const call = calls.get(id)
  if (call) {
    call(outcome)
    const message = `${label} · ${title}`
    update(chatId, (chat) =>
      applyEvents(chat, [{ type: "notice", message }], Date.now())
    )
  } else {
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
