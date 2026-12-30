import { isSubagentCall, subagentTitle } from "@/lib/chat/subagents"
import { isWriting } from "@/lib/chat/written"
import {
  countLineComments,
  summarizeLineComments,
} from "@/lib/line-comments/format"
import { secretOutcome } from "@/lib/orchestration/secrets"
import { iso, named, toDriver, toRunId, toSelection } from "@/lib/remote/names"
import { toPatch } from "@/lib/remote/patch"
import { planStatuses, remotePlanId } from "@/lib/remote/plans"
import type { RemoteContext } from "@/lib/remote/threads"
import {
  messageId,
  type RemoteRequest,
  type Row,
  requestKind,
  runStatus,
  secretItemId,
  toThread,
} from "@/lib/remote/threads"
import type { FileDiff } from "@/models/agents/session"
import type {
  ChatAttachment,
  ChatTurn,
  Conversation,
  Prompt,
  ReplyPart,
  ToolPart,
} from "@/models/chat"
import type { SecretRequest } from "@/models/secret"

/** Apart enough that everything in a message fits between it and the next. */
const TURN_STRIDE = 10_000_000
const PART_STRIDE = 100
const ERROR_PLACE = TURN_STRIDE - 1
const CHANGES_PLACE = TURN_STRIDE - 1000
const LAST_PART_PLACE = CHANGES_PLACE - PART_STRIDE

/** Phones hold a whole chat in memory, so long output is only sent when asked for. */
const OUTPUT_LENGTH = 2000
const PATCH_LENGTH = 40_000
const ERROR_LENGTH = 4000
const LARGEST_IMAGE = 10 * 1024 * 1024
const LARGEST_FILE = 20 * 1024 * 1024

/** How much of what tools returned goes along: a bit of it, none, or all. */
export type Detail = "short" | "none" | "full"

/** What apps keep of a chat's messages, by the names T3 Code gives them. */
export type Records = {
  runs: Row[]
  nodes: Row[]
  subagents: Row[]
  runtimeRequests: Row[]
  messages: Row[]
  plans: Row[]
  turnItems: Row[]
}

function noRecords(): Records {
  return {
    runs: [],
    nodes: [],
    subagents: [],
    runtimeRequests: [],
    messages: [],
    plans: [],
    turnItems: [],
  }
}

type Place = { chatId: string; turn: ChatTurn; index: number; detail: Detail }

export function toNodeId(turnId: string): string {
  return `node:${turnId}`
}

const known = new WeakMap<ChatTurn, Place & { records: Records }>()

/**
 * Turns a message and its reply into records. A turn that didn't change gives
 * the same ones, so only what is new is compared and sent.
 */
export function turnRecords(place: Place): Records {
  const before = known.get(place.turn)
  if (
    before?.chatId === place.chatId &&
    before.index === place.index &&
    before.detail === place.detail
  ) {
    return before.records
  }
  const records = makeTurnRecords(place)
  known.set(place.turn, { ...place, records })
  return records
}

function makeTurnRecords(place: Place): Records {
  const { chatId, turn, index } = place
  const { prompt, status, startedAt, endedAt } = turn
  const records = noRecords()
  records.runs.push({
    ...runBase(chatId, turn.id, turn.model, prompt),
    ordinal: index + 1,
    rootNodeId: toNodeId(turn.id),
    status,
    requestedAt: iso(startedAt),
    startedAt: iso(startedAt),
    completedAt: endedAt ? iso(endedAt) : null,
  })
  records.nodes.push({
    id: toNodeId(turn.id),
    threadId: chatId,
    runId: toRunId(turn.id),
    parentNodeId: null,
    rootNodeId: toNodeId(turn.id),
    kind: "root_turn",
    status,
    countsForRun: true,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt: iso(startedAt),
    completedAt: endedAt ? iso(endedAt) : null,
  })
  if (prompt) {
    const message = userMessage(chatId, turn.id, prompt, startedAt)
    records.messages.push({ ...message, nodeId: toNodeId(turn.id) })
    records.turnItems.push({
      ...itemBase(place, `user:${turn.id}`, 0, {
        startedAt,
        endedAt: startedAt,
      }),
      type: "user_message",
      createdBy: message.createdBy,
      creationSource: message.creationSource,
      messageId: prompt.id,
      inputIntent: "turn_start",
      text: said(prompt),
      attachments: message.attachments,
    })
  }
  turn.parts.forEach((part, partIndex) => {
    const ordinal = Math.min(
      (partIndex + 1) * PART_STRIDE,
      LAST_PART_PLACE + partIndex
    )
    addPart(records, place, part, ordinal)
  })
  const hasEdits = turn.parts.some(
    (part) => part.type === "tool" && part.tool.diffs.length
  )
  // What its commands changed, which no tool of its own says.
  if (!hasEdits) {
    const at = endedAt ?? startedAt
    turn.changes?.forEach((diff, position) => {
      const id = `changes:${turn.id}:${position}`
      const base = itemBase(
        place,
        id,
        CHANGES_PLACE + Math.min(position, 900),
        {
          startedAt: at,
          endedAt: at,
        }
      )
      records.turnItems.push(fileChange(base, diff, place.detail))
    })
  }
  if (turn.error?.trim()) {
    const at = endedAt ?? startedAt
    records.turnItems.push({
      ...itemBase(place, `error:${turn.id}`, ERROR_PLACE, {
        startedAt: at,
        endedAt: at,
      }),
      status: "failed",
      type: "error",
      failure: {
        class: "unknown",
        message: turn.error.trim().slice(0, ERROR_LENGTH).trim(),
        code: null,
        retryable: null,
      },
    })
  }
  return records
}

function runBase(
  chatId: string,
  turnId: string,
  model: ChatTurn["model"],
  prompt: Prompt | undefined
): Row {
  return {
    id: toRunId(turnId),
    threadId: chatId,
    providerInstanceId: toDriver(model.agent),
    modelSelection: toSelection(model, prompt?.effort),
    providerThreadId: null,
    userMessageId: prompt?.id ?? turnId,
    activeAttemptId: null,
    checkpointId: null,
    contextHandoffId: null,
  }
}

/** These apps show line comments as the text they are. */
function said({ text, lineComments }: Prompt): string {
  return [text, summarizeLineComments(lineComments)]
    .filter(Boolean)
    .join("\n\n")
}

function userMessage(
  chatId: string,
  turnId: string,
  prompt: Prompt,
  at: number
): Row {
  const isOwn = !prompt.watch && !prompt.sentBy
  return {
    createdBy: isOwn
      ? "user"
      : prompt.sentBy?.kind === "chat" || prompt.sentBy?.kind === "outside"
        ? "agent"
        : "system",
    creationSource: isOwn
      ? "web"
      : prompt.sentBy?.kind === "outside"
        ? "mcp"
        : "server",
    id: prompt.id,
    threadId: chatId,
    runId: toRunId(turnId),
    nodeId: null,
    role: "user",
    text: said(prompt),
    attachments: prompt.attachments.map(toAttachment),
    streaming: false,
    createdAt: iso(at),
    updatedAt: iso(at),
  }
}

export function toAttachment({
  id,
  name,
  size,
  type,
  kind,
}: ChatAttachment): Record<string, unknown> {
  const isImage = kind === "image" && /^image\//i.test(type)
  return {
    type: isImage ? "image" : "file",
    id,
    name: named(name.slice(0, 255), "File"),
    mimeType: named(type.slice(0, 100), "application/octet-stream"),
    // Apps refuse sizes over T3 Code's own limits, and only show them.
    sizeBytes: isImage
      ? Math.min(size, LARGEST_IMAGE)
      : Math.min(Math.max(size, 1), LARGEST_FILE),
  }
}

type Span = { startedAt: number; endedAt?: number }

function itemBase(
  { chatId, turn, index }: Pick<Place, "chatId" | "turn" | "index">,
  id: string,
  ordinal: number,
  { startedAt, endedAt }: Span
): Row {
  return {
    id,
    threadId: chatId,
    runId: toRunId(turn.id),
    nodeId: toNodeId(turn.id),
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: index * TURN_STRIDE + ordinal,
    status: endedAt || turn.status !== "running" ? "completed" : "running",
    title: null,
    startedAt: iso(startedAt),
    completedAt: endedAt ? iso(endedAt) : null,
    updatedAt: iso(endedAt ?? startedAt),
  }
}

function addPart(
  records: Records,
  place: Place,
  part: ReplyPart,
  ordinal: number
): void {
  const { chatId, turn } = place
  const isStreaming = !part.endedAt && turn.status === "running"
  const base = itemBase(
    place,
    // Written parts share an item shape. A text that becomes a plan keeps its id.
    `${isWriting(part) ? "text" : part.type}:${turn.id}:${part.id}`,
    ordinal,
    part
  )
  switch (part.type) {
    case "planDocument": {
      const planId = remotePlanId(turn.id, part.id)
      records.plans.push({
        id: planId,
        threadId: chatId,
        runId: toRunId(turn.id),
        nodeId: toNodeId(turn.id),
        // The chat as a whole says whether it was done, in `chatRecords`.
        status: isStreaming ? "draft" : "active",
        kind: "proposed_plan",
        markdown: part.text,
      })
      records.turnItems.push({
        ...base,
        type: "proposed_plan",
        planId,
        markdown: part.text,
        streaming: isStreaming,
      })
      return
    }
    case "text":
    case "html": {
      const id = messageId(turn.id, part.id)
      records.messages.push({
        createdBy: "agent",
        creationSource: "provider",
        id,
        threadId: chatId,
        runId: toRunId(turn.id),
        nodeId: toNodeId(turn.id),
        role: "assistant",
        text: part.text,
        attachments: [],
        streaming: isStreaming,
        createdAt: iso(part.startedAt),
        updatedAt: iso(part.endedAt ?? part.startedAt),
      })
      records.turnItems.push({
        ...base,
        type: "assistant_message",
        messageId: id,
        text: part.text,
        streaming: isStreaming,
      })
      return
    }
    case "thinking":
      records.turnItems.push({
        ...base,
        type: "reasoning",
        text: part.text,
        streaming: isStreaming,
      })
      return
    case "plan": {
      const planId = `plan:${turn.id}:${part.id}`
      const isDone = part.steps.every(({ status }) => status === "done")
      const steps = part.steps.map(({ text, status }, index) => ({
        id: String(index),
        text: named(text, "Step"),
        status: status === "done" ? "completed" : status,
      }))
      const explanation = part.explanation?.trim()
      records.plans.push({
        id: planId,
        threadId: chatId,
        runId: toRunId(turn.id),
        nodeId: toNodeId(turn.id),
        status: isDone ? "completed" : "active",
        kind: "todo_list",
        steps,
        ...(explanation && { explanation }),
      })
      records.turnItems.push({
        ...base,
        type: "todo_list",
        planId,
        steps,
        ...(explanation && { explanation }),
      })
      return
    }
    case "notice":
      records.turnItems.push({
        ...base,
        type: "system_notice",
        message: part.text,
        level: "info",
      })
      return
    case "tool":
      if (isSubagentCall(part)) addSubagent(records, place, part, base)
      // What a subagent did shows as its result.
      else if (!part.tool.parentId) {
        records.turnItems.push(...toolItems(place, part, base, ordinal))
      }
      return
    case "subagentText":
  }
}

const toolStatus = {
  running: "running",
  done: "completed",
  failed: "failed",
  declined: "cancelled",
} as const

function addSubagent(
  records: Records,
  { chatId, turn }: Place,
  part: ToolPart,
  base: Row
): void {
  const { tool, startedAt, endedAt } = part
  const id = `subagent:${turn.id}:${tool.id}`
  const status = toolStatus[tool.status]
  const latest = turn.parts.findLast(
    (step) => step.type === "subagentText" && step.parentId === tool.id
  )
  const said = latest?.type === "subagentText" ? latest.text.trim() : ""
  const isOver = tool.status !== "running"
  const shared = {
    origin: "provider_native",
    driver: toDriver(turn.model.agent),
    providerInstanceId: toDriver(turn.model.agent),
    childThreadId: null,
    prompt: tool.prompt ?? tool.subject,
    ...(!isOver && said && { progress: said.slice(0, OUTPUT_LENGTH) }),
    result: isOver ? said || tool.output : null,
  }
  records.subagents.push({
    ...shared,
    id,
    threadId: chatId,
    runId: toRunId(turn.id),
    parentNodeId: toNodeId(turn.id),
    createdBy: "agent",
    providerThreadId: null,
    nativeTaskRef: null,
    title: subagentTitle(part),
    model: null,
    status,
    startedAt: iso(startedAt),
    completedAt: endedAt ? iso(endedAt) : null,
    updatedAt: iso(endedAt ?? startedAt),
  })
  records.turnItems.push({
    ...base,
    ...shared,
    status,
    title: subagentTitle(part),
    type: "subagent",
    subagentId: id,
  })
}

function toolItems(
  place: Place,
  { tool }: ToolPart,
  shared: Row,
  ordinal: number
): Row[] {
  const { detail, index } = place
  const base = { ...shared, status: toolStatus[tool.status] }
  switch (tool.kind) {
    case "command":
      return [
        {
          ...base,
          type: "command_execution",
          input: tool.subject,
          ...output(tool.output, detail),
        },
      ]
    case "edit":
      if (!tool.diffs.length) {
        const fileName = named(tool.subject, "File")
        return [{ ...base, type: "file_change", fileName }]
      }
      return tool.diffs.map((diff, position) =>
        fileChange(
          {
            ...base,
            id: position ? `${base.id}:${position}` : base.id,
            ordinal:
              index * TURN_STRIDE +
              ordinal +
              Math.min(position, PART_STRIDE - 2),
          },
          diff,
          detail
        )
      )
    case "search":
      return [{ ...base, type: "file_search", pattern: tool.subject }]
    case "web":
      return [{ ...base, type: "web_search", patterns: [tool.subject] }]
    default: {
      const isRead = tool.kind === "read"
      return [
        {
          ...base,
          type: "dynamic_tool",
          toolName: isRead
            ? "Read"
            : named(tool.subject.split("\n")[0], "Tool"),
          input: isRead ? { file_path: tool.subject } : {},
          ...output(tool.output, detail),
        },
      ]
    }
  }
}

function output(
  text: string | null,
  detail: Detail
): { output?: string; outputOmitted?: true } {
  if (!text) return {}
  if (detail === "none") return { outputOmitted: true }
  if (detail === "full" || text.length <= OUTPUT_LENGTH) return { output: text }
  // The end says how it went.
  return { output: text.slice(-OUTPUT_LENGTH), outputOmitted: true }
}

const operations = { created: "create", edited: "edit", deleted: "delete" }

function fileChange(base: Row, diff: FileDiff, detail: Detail): Row {
  const patch = diff.isBinary || detail === "none" ? "" : toPatch(diff)
  return {
    ...base,
    type: "file_change",
    fileName: named(diff.path, "File"),
    additions: diff.added,
    deletions: diff.removed,
    operation: operations[diff.change],
    ...(patch &&
      (detail === "full" || patch.length <= PATCH_LENGTH) && {
        diffStr: patch,
      }),
  }
}

/** Something the agent asked, and where in the reply it did. */
export type AskedRequest = {
  request: RemoteRequest | SecretRequest
  turnId: string
  ordinal: number
  askedAt: number
  /** Missing while it waits. */
  answeredAt?: number
}

/** Notes where a request belongs, which its reply grows past later. */
export function placeRequest(
  chat: Conversation,
  request: RemoteRequest | SecretRequest,
  now: number
): AskedRequest | undefined {
  const index = chat.turns.length - 1
  const turn = chat.turns[index]
  if (!turn) return undefined
  const place = turn.parts.length * PART_STRIDE + PART_STRIDE - 1
  return {
    request,
    turnId: turn.id,
    ordinal: index * TURN_STRIDE + Math.min(place, CHANGES_PLACE - 1),
    askedAt: now,
  }
}

function addRequest(
  records: Records,
  chat: Conversation,
  { request, turnId, ordinal, askedAt, answeredAt }: AskedRequest
): void {
  const index = chat.turns.findIndex(({ id }) => id === turnId)
  const turn = chat.turns[index]
  if (!turn) return
  if (request.type === "secret") {
    const span = { startedAt: askedAt, endedAt: answeredAt }
    const base = itemBase(
      { chatId: chat.id, turn, index },
      secretItemId(request.id),
      0,
      span
    )
    records.turnItems.push({
      ...base,
      ordinal,
      ...secretItem(request, answeredAt),
    })
    return
  }
  records.runtimeRequests.push({
    id: request.id,
    nodeId: toNodeId(turnId),
    providerTurnId: null,
    nativeRequestRef: null,
    kind: requestKind(request),
    status: answeredAt ? "resolved" : "pending",
    responseCapability: {
      type: "live",
      providerSessionId: `session:${chat.id}`,
    },
    createdAt: iso(askedAt),
    resolvedAt: answeredAt ? iso(answeredAt) : null,
  })
  const base = {
    ...itemBase({ chatId: chat.id, turn, index }, `request:${request.id}`, 0, {
      startedAt: askedAt,
      endedAt: answeredAt,
    }),
    ordinal,
    status: answeredAt ? "completed" : "waiting",
    requestId: request.id,
  }
  if (request.type === "question") {
    records.turnItems.push({
      ...base,
      type: "user_input_request",
      questions: request.questions.map((question, position) => ({
        id: questionId(question.id, position),
        header: named(question.header, "Question"),
        question: named(question.text, "Question"),
        options: question.options.map(({ label, description }) => ({
          label: named(label, "Option"),
          description: named(description, named(label, "Option")),
        })),
        multiSelect: question.multiple,
      })),
    })
    return
  }
  const accepts = [
    { decision: "accept", label: "Allow" },
    ...(request.canAlwaysAllow
      ? [{ decision: "acceptForSession", label: "Always allow" }]
      : []),
    { decision: "decline", label: "Deny" },
  ]
  records.turnItems.push({
    ...base,
    type: "approval_request",
    requestKind: requestKind(request),
    prompt: request.subject,
    ...(request.reason?.trim() && { reason: request.reason }),
    options: accepts,
  })
}

const itemStatuses = {
  pending: "waiting",
  saved: "completed",
  declined: "cancelled",
  cancelled: "cancelled",
} as const

/**
 * A secret card as T3 Code's `secret_request` item. A single value has no
 * `fields`, and a card for a secretRef has no `delivery`, which apps only
 * know as a file. What was typed is never in it.
 */
function secretItem(
  request: SecretRequest,
  answeredAt?: number
): Record<string, unknown> {
  const status = answeredAt ? secretOutcome(request.id) : "pending"
  const label = named(request.label, "Secret")
  const [only] = request.fields
  return {
    status: itemStatuses[status],
    title: label,
    type: "secret_request",
    label,
    reason: request.reason,
    ...(request.url && { url: request.url }),
    ...(request.isSingle
      ? only?.placeholder
        ? { placeholder: only.placeholder }
        : {}
      : {
          fields: request.fields.map((field) => ({
            name: named(field.name, "value"),
            label: named(field.label, "Value"),
            ...(field.placeholder && { placeholder: field.placeholder }),
            ...(field.isVisible && { secret: false }),
            ...(field.isOptional && { optional: true }),
          })),
        }),
    ...(request.delivery !== "secretRef" && { delivery: "file" }),
    secretStatus: status,
  }
}

/** The id apps answer a question by, when its own is one they accept. */
export function questionId(id: string, position: number): string {
  return id && id === id.trim() ? id : `question-${position}`
}

/** Turns a whole chat into the records apps keep. */
export function chatRecords(
  chat: Conversation,
  asked: readonly AskedRequest[],
  detailOf: (index: number) => Detail
): Records {
  const records = noRecords()
  const names = Object.keys(records) as (keyof Records)[]
  chat.turns.forEach((turn, index) => {
    const detail = detailOf(index)
    const own = turnRecords({ chatId: chat.id, turn, index, detail })
    for (const name of names) records[name].push(...own[name])
  })
  const last = chat.turns.at(-1)
  if (last?.status === "running") {
    const status = runStatus(chat)
    const run = records.runs.at(-1)
    if (run && status !== run.status) {
      records.runs[records.runs.length - 1] = { ...run, status }
    }
  }
  chat.queue.forEach((prompt, position) => {
    const at = chat.updatedAt.getTime()
    records.runs.push({
      ...runBase(chat.id, prompt.id, prompt.model, prompt),
      ordinal: chat.turns.length + position + 1,
      rootNodeId: null,
      status: "queued",
      queuePosition: position + 1,
      requestedAt: iso(at),
      startedAt: null,
      completedAt: null,
    })
    const message = userMessage(chat.id, prompt.id, prompt, at)
    // An app can edit one that waits, and sends back all the text it shows.
    const count = prompt.lineComments?.length ?? 0
    const isEmpty = !prompt.text && !prompt.attachments.length && count > 0
    const text = isEmpty ? countLineComments(count) : prompt.text
    records.messages.push({ ...message, text })
  })
  for (const request of asked) addRequest(records, chat, request)
  settlePlans(records, chat)
  return records
}

/** A plan's status depends on what came after it, which its turn can't know. */
function settlePlans(records: Records, chat: Conversation): void {
  if (!records.plans.some(({ kind }) => kind === "proposed_plan")) return
  const statuses = planStatuses(chat.turns)
  records.plans = records.plans.map((plan) => {
    const status = statuses.get(plan.id)
    return status && status !== plan.status ? { ...plan, status } : plan
  })
}

/** A whole chat as apps hold it, to read once or to start following it. */
export function toProjection(
  chat: Conversation,
  records: Records,
  context: RemoteContext
): Row {
  const visible = records.turnItems.toSorted(
    (a, b) => Number(a.ordinal) - Number(b.ordinal)
  )
  return {
    id: chat.id,
    thread: toThread(chat, context),
    attempts: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    ...records,
    visibleTurnItems: visible.map((item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: chat.id,
      sourceItemId: item.id,
      item,
    })),
    updatedAt: iso(chat.updatedAt),
  }
}
