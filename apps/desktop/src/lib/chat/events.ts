import { isSubagentCall } from "@/lib/chat/subagents"
import type { SessionEvent } from "@/models/agents/session"
import type {
  ChatModel,
  ChatTurn,
  Conversation,
  HtmlPart,
  ReplyPart,
} from "@/models/chat"

/**
 * Adds what an agent reported to a conversation. Only what changed gets a new
 * object, so everything else skips rendering.
 */
export function applyEvents(
  chat: Conversation,
  events: readonly SessionEvent[],
  now: number
): Conversation {
  return events.reduce((next, event) => applyEvent(next, event, now), chat)
}

function applyEvent(
  chat: Conversation,
  event: SessionEvent,
  now: number
): Conversation {
  switch (event.type) {
    case "commands":
      return chat
    case "ready":
    case "forgotten":
    // Offered by the composer, never kept with the chat.
    case "suggestion":
      return chat
    case "turnStarted": {
      const last = chat.turns.at(-1)
      if (!last || last.status === "running") return chat
      return {
        ...chat,
        limit: undefined,
        turns: [...chat.turns, startTurn(last.model, now)],
      }
    }
    case "text":
    case "thinking":
    case "planDocument":
      return updateParts(chat, (parts) => {
        const index = findPart(parts, event.type, event.id)
        const part = parts[index]
        if (part?.type === event.type) {
          return replace(parts, index, {
            ...part,
            text: part.text + event.delta,
          })
        }
        return [
          ...settle(parts, now),
          { type: event.type, id: event.id, text: event.delta, startedAt: now },
        ]
      })
    case "subagentText":
      // A subagent works beside the reply, so the reply's own part goes on.
      return updateHolding(chat, [event.parentId], (parts) => {
        const index = findPart(parts, "subagentText", event.id)
        const part = parts[index]
        if (part?.type === "subagentText") {
          return replace(parts, index, { ...part, text: event.text })
        }
        const { id, parentId, text } = event
        return [
          ...parts,
          { type: "subagentText", id, parentId, text, startedAt: now },
        ]
      })
    case "tool":
      return updateHolding(
        chat,
        [event.tool.id, event.tool.parentId],
        (parts) => {
          const { tool } = event
          const index = findPart(parts, "tool", tool.id)
          const part = parts[index]
          const endedAt = tool.status === "running" ? undefined : now
          if (part?.type === "tool") {
            // Streamed output stays when the final report leaves it out.
            const output = tool.output ?? part.tool.output
            return replace(parts, index, {
              ...part,
              tool: { ...tool, output },
              endedAt: part.endedAt ?? endedAt,
            })
          }
          return [
            ...settle(parts, now),
            { type: "tool", id: tool.id, tool, startedAt: now, endedAt },
          ]
        }
      )
    case "toolOutput":
      return updateHolding(chat, [event.id], (parts) => {
        const index = findPart(parts, "tool", event.id)
        const part = parts[index]
        if (part?.type !== "tool") return parts
        const output = (part.tool.output ?? "") + event.delta
        return replace(parts, index, {
          ...part,
          tool: { ...part.tool, output },
        })
      })
    case "plan":
      return updateParts(chat, (parts) => {
        const index = parts.findIndex(({ type }) => type === "plan")
        const part = parts[index]
        if (part?.type === "plan") {
          return replace(parts, index, {
            ...part,
            steps: event.steps,
            explanation: event.explanation ?? part.explanation,
          })
        }
        return [
          ...settle(parts, now),
          {
            type: "plan",
            id: "plan",
            steps: event.steps,
            explanation: event.explanation,
            startedAt: now,
          },
        ]
      })
    case "notice":
      return updateParts(chat, (parts) => [
        ...settle(parts, now),
        {
          type: "notice",
          id: `notice-${parts.length}`,
          text: event.message,
          startedAt: now,
        },
      ])
    case "permission":
      return {
        ...chat,
        requests: [...chat.requests, { type: "permission", ...event.request }],
      }
    case "question":
      return { ...chat, requests: [...chat.requests, event] }
    case "requestClosed":
      return {
        ...chat,
        requests: chat.requests.filter(({ id }) => id !== event.id),
      }
    case "context": {
      const { usedTokens, maxTokens, segments } = event
      return { ...chat, context: { usedTokens, maxTokens, segments } }
    }
    case "changes": {
      const turn = chat.turns.at(-1)
      if (turn?.status !== "running") return chat
      const changed = { ...turn, changes: event.diffs }
      return { ...chat, turns: [...chat.turns.slice(0, -1), changed] }
    }
    case "limitReached": {
      const { resetsAt, windowMinutes } = event
      return {
        ...chat,
        limit: {
          // One that passed says nothing about when to try again.
          resetsAt: resetsAt && resetsAt > now ? resetsAt : undefined,
          windowMinutes: windowMinutes ?? undefined,
        },
      }
    }
    case "closed":
      return loseAgent(chat, now)
    case "turnEnded":
      return endTurn(chat, event.outcome, event.message ?? undefined, now)
  }
}

export function startTurn(
  model: ChatModel,
  now: number,
  prompt?: ChatTurn["prompt"]
): ChatTurn {
  return {
    id: prompt?.id ?? crypto.randomUUID(),
    prompt,
    model,
    parts: [],
    status: "running",
    startedAt: now,
  }
}

/** Closes the running turn, along with anything still open in it. */
export function endTurn(
  chat: Conversation,
  status: Exclude<ChatTurn["status"], "running">,
  error: string | undefined,
  now: number
): Conversation {
  const turn = chat.turns.at(-1)
  if (turn?.status !== "running") return chat
  const isDone = status === "completed"
  // A subagent in the background goes on after the reply, with its calls
  // and the subagents it started. A call comes after the one it's part of.
  const working = new Set<string>()
  for (const part of isDone ? turn.parts : []) {
    if (part.type !== "tool" || !isRunning(part)) continue
    const parent = part.tool.parentId
    if (isSubagentCall(part) || (parent && working.has(parent))) {
      working.add(part.id)
    }
  }
  const written =
    isDone && turn.prompt?.mode === "plan"
      ? promotePlan(turn.parts)
      : turn.parts
  const parts = settle(written, now).map((part): ReplyPart => {
    if (part.type !== "tool" || part.tool.status !== "running") return part
    if (working.has(part.id)) return part
    const tool = {
      ...part.tool,
      status: isDone ? ("done" as const) : ("failed" as const),
    }
    return { ...part, tool, endedAt: now }
  })
  const ended: ChatTurn = { ...turn, parts, status, error, endedAt: now }
  const next = {
    ...chat,
    turns: [...chat.turns.slice(0, -1), ended],
    // A card for a secret goes on after the reply, unless that was cut off.
    requests: chat.requests.filter(
      (request) =>
        request.type === "secret" && (isDone || request.turnId !== turn.id)
    ),
    updatedAt: new Date(now),
  }
  // A reply that failed or was stopped took its session's subagents along.
  return isDone ? next : settleSubagents(next, now)
}

/**
 * Some agents answer with the plan as plain text. The last text with a heading
 * is the plan then; one without is a question or a short answer.
 */
function promotePlan(parts: ReplyPart[]): ReplyPart[] {
  if (parts.some(({ type }) => type === "planDocument")) return parts
  const index = parts.findLastIndex(({ type }) => type === "text")
  const part = parts[index]
  if (part?.type !== "text" || !/^#{1,3} \S/m.test(part.text)) return parts
  return replace(parts, index, { ...part, type: "planDocument" })
}

function isRunning(part: ReplyPart): boolean {
  return part.type === "tool" && part.tool.status === "running"
}

/**
 * Ends the subagents still working after their reply, when their session is
 * gone: they won't report anymore.
 */
export function settleSubagents(chat: Conversation, now: number): Conversation {
  if (!chat.turns.some(({ parts }) => parts.some(isRunning))) return chat
  const turns = chat.turns.map((turn) => {
    if (turn.status === "running" || !turn.parts.some(isRunning)) return turn
    const parts = turn.parts.map((part): ReplyPart => {
      if (part.type !== "tool" || part.tool.status !== "running") return part
      return { ...part, tool: { ...part.tool, status: "failed" }, endedAt: now }
    })
    return { ...turn, parts }
  })
  return { ...chat, turns }
}

/**
 * Ends what outlived its reply when the agent is gone: its subagents, and what
 * they asked. Nobody would close those requests anymore, except the cards for
 * a secret, which rcode answers itself.
 */
export function loseAgent(chat: Conversation, now: number): Conversation {
  const settled = settleSubagents(chat, now)
  const secrets = settled.requests.filter(({ type }) => type === "secret")
  return secrets.length < settled.requests.length
    ? { ...settled, requests: secrets }
    : settled
}

/**
 * Updates the reply that holds a call, which can be one that ended: a
 * subagent goes on after it. Else, the reply in progress.
 */
function updateHolding(
  chat: Conversation,
  ids: (string | null | undefined)[],
  update: (parts: ReplyPart[]) => ReplyPart[]
): Conversation {
  const at = ids
    .filter((id): id is string => Boolean(id))
    .map((id) =>
      chat.turns.findLastIndex(({ parts }) =>
        parts.some((part) => part.type === "tool" && part.id === id)
      )
    )
    .find((index) => index >= 0)
  const turn = at === undefined ? undefined : chat.turns[at]
  if (at === undefined || !turn || turn.status === "running") {
    return updateParts(chat, update)
  }
  const parts = update(turn.parts)
  if (parts === turn.parts) return chat
  const turns = [...chat.turns]
  turns[at] = { ...turn, parts }
  return { ...chat, turns }
}

/** Publishes a checked page only to the turn that requested it. */
export function appendHtml(
  chat: Conversation,
  turnId: string,
  part: HtmlPart
): Conversation {
  if (chat.turns.at(-1)?.id !== turnId) return chat
  return updateParts(chat, (parts) => [...settle(parts, part.startedAt), part])
}

function updateParts(
  chat: Conversation,
  update: (parts: ReplyPart[]) => ReplyPart[]
): Conversation {
  const turn = chat.turns.at(-1)
  if (turn?.status !== "running") return chat
  const parts = update(turn.parts)
  if (parts === turn.parts) return chat
  return { ...chat, turns: [...chat.turns.slice(0, -1), { ...turn, parts }] }
}

/** Ends the thought or text in progress, since the agent moved on. */
function settle(parts: ReplyPart[], now: number): ReplyPart[] {
  const last = parts.at(-1)
  if (!last || last.endedAt || last.type === "tool") return parts
  return replace(parts, parts.length - 1, { ...last, endedAt: now })
}

function findPart(
  parts: readonly ReplyPart[],
  type: ReplyPart["type"],
  id: string
): number {
  return parts.findLastIndex((part) => part.type === type && part.id === id)
}

function replace(
  parts: readonly ReplyPart[],
  index: number,
  part: ReplyPart
): ReplyPart[] {
  const next = [...parts]
  next[index] = part
  return next
}
