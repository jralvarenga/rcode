import { parseEvents } from "@/lib/agents/session"
import { applyEvents, endTurn, startTurn } from "@/lib/chat/events"
import type {
  ImportableSession,
  Transcript,
} from "@/models/agents/session-import"
import type {
  Access,
  ChatModel,
  ChatTurn,
  Conversation,
  ReplyPart,
} from "@/models/chat"

const TITLE_LENGTH = 100

interface Options {
  session: ImportableSession
  transcript: Transcript
  /** The model that answered. */
  answeredBy: ChatModel
  /** The one the next message goes to. */
  model: ChatModel
  effort: string | undefined
  access: Access
  now: number
}

/**
 * The model that answered, and the one to go on with: the same while its CLI
 * still offers it. Neither when nothing says what the provider has.
 */
export function pickModels(
  { agent }: ImportableSession,
  used: string | null,
  models: readonly ChatModel[]
): { answeredBy: ChatModel; model: ChatModel } | undefined {
  const known = models.find(
    ({ cliId, efforts }) =>
      cliId === used ||
      (used && efforts.some(({ modelId }) => modelId === used))
  )
  if (known) return { answeredBy: known, model: known }
  const next = models.find(({ isDefault }) => isDefault) ?? models[0]
  const old: ChatModel | undefined = used
    ? {
        id: `${agent}:${used}`,
        agent,
        cliId: used,
        name: used,
        note: null,
        isDefault: false,
        efforts: [],
        defaultEffort: null,
      }
    : undefined
  const model = next ?? old
  return model && { answeredBy: old ?? model, model }
}

/**
 * Turns what was said outside of rcode into a chat whose agent goes on with
 * the very same conversation.
 */
export function toConversation(options: Options): Conversation {
  const { session, transcript, answeredBy, model, effort, access } = options
  const { agent, id, folder, worktree, branch } = session
  const updatedAt = session.updatedAt || options.now
  let time = transcript.steps.find(({ at }) => at !== null)?.at ?? updatedAt
  let chat: Conversation = {
    id: crypto.randomUUID(),
    title: "",
    folder,
    worktree: worktree ?? undefined,
    branch: branch ?? undefined,
    updatedAt: new Date(updatedAt),
    // It would settle right away for being old, or for its merged branch.
    unsettledAt: new Date(options.now),
    thread: { agent, id },
    turns: transcript.omitted ? [omittedTurn(transcript.omitted)] : [],
    queue: [],
    requests: [],
  }

  function omittedTurn(count: number): ChatTurn {
    const text =
      count === 1
        ? "1 earlier message isn’t shown here. The agent still has it."
        : `${count} earlier messages aren’t shown here. The agent still has them.`
    const part: ReplyPart = {
      type: "notice",
      id: "omitted",
      text,
      startedAt: time,
      endedAt: time,
    }
    return {
      ...startTurn(answeredBy, time),
      parts: [part],
      status: "completed",
      endedAt: time,
    }
  }

  function start(prompt?: ChatTurn["prompt"]): void {
    chat = {
      ...chat,
      turns: [...chat.turns, startTurn(answeredBy, time, prompt)],
    }
  }

  for (const step of transcript.steps) {
    if (step.type === "prompt") {
      // The reply before it ended at its own last step.
      chat = endTurn(chat, "completed", undefined, time)
      time = step.at ?? time
      start({
        id: crypto.randomUUID(),
        text: step.text,
        attachments: [],
        model,
        effort,
        access,
      })
      continue
    }
    time = step.at ?? time
    const events = parseEvents([step.event])
    const isOver = chat.turns.at(-1)?.status !== "running"
    // An agent can go on by itself, but not to say again that it stopped.
    if (isOver && events.some(startsReply)) start()
    chat = applyEvents(chat, events, time)
  }
  chat = endTurn(chat, "completed", undefined, time)

  const asked = chat.turns.findLast(({ prompt }) => prompt)
  const first = chat.turns.find(({ prompt }) => prompt)?.prompt?.text
  const last = chat.turns.at(-1)
  return {
    ...chat,
    importedFrom: { agent, id, turnId: last?.id ?? "" },
    title: session.title ?? titleOf(first ?? ""),
    updatedAt: new Date(updatedAt),
    askedAt: asked && new Date(asked.startedAt),
    // What it did is from before rcode, so it stays out of the knowledge.
    turns: chat.turns.map((turn) => ({
      ...turn,
      // The next message would repeat one that was stopped, for an agent that
      // may have missed it. This one has it in its own conversation.
      status: turn === last ? "completed" : turn.status,
      parts: turn.parts.map(finishPart),
      record: { skip: true },
    })),
  }

  function startsReply(event: { type: string; tool?: { id: string } }) {
    if (event.type === "turnEnded") return false
    // A subagent of an earlier reply reports there.
    const id = event.tool?.id
    return !(
      id && chat.turns.some(({ parts }) => parts.some((part) => part.id === id))
    )
  }
}

/**
 * Whether nothing was asked in an imported chat yet. Until then rcode never
 * wakes its agent by itself.
 */
export function isUntouchedImport({
  importedFrom,
  turns,
}: Pick<Conversation, "importedFrom" | "turns">): boolean {
  return importedFrom !== undefined && turns.at(-1)?.id === importedFrom.turnId
}

/** Nothing works anymore, even what never said how it ended. */
function finishPart(part: ReplyPart): ReplyPart {
  if (part.type !== "tool" || part.tool.status !== "running") return part
  const endedAt = part.endedAt ?? part.startedAt
  return { ...part, tool: { ...part.tool, status: "done" }, endedAt }
}

function titleOf(text: string): string {
  const line = text.trim().split("\n", 1)[0] ?? ""
  if (!line) return "Imported chat"
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH)}…` : line
}
