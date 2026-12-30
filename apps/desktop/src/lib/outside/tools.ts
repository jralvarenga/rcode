import { z } from "zod"

import {
  clip,
  finalAnswer,
  isDelegate,
  isOver,
  taskStatus,
} from "@/lib/chat/delegates"
import { openChat, startHistory } from "@/lib/chat/history"
import { listChats } from "@/lib/chat/list"
import { usePreferences } from "@/lib/chat/preferences"
import { sendPrompt, startChat, stop, useChatStore } from "@/lib/chat/store"
import { isWriting } from "@/lib/chat/written"
import { errorMessage } from "@/lib/errors"
import { withLineComments } from "@/lib/line-comments/format"
import { waitForChat } from "@/lib/orchestration/runner"
import {
  chooseListedModel,
  lowestAccess,
  readProviders,
} from "@/lib/orchestration/targets"
import { projectOf } from "@/lib/orchestration/tool"
import { settingsFor } from "@/lib/projects/settings"
import { useProjectStore } from "@/lib/projects/store"
import { agentIdSchema } from "@/models/agents/connection"
import type { Access, AgentId, Conversation } from "@/models/chat"
import { type OutsideLevel, outsideLevelSchema } from "@/models/outside"

// The tools agents outside rcode get over MCP (FR-OR-9), after T3 Code's
// outside agents. They act for the app the person signed in, never as a chat,
// so none of them hands out tasks, asks for secrets or uses devices.

const MAX_WAIT_SECONDS = 45
const MAX_LISTED = 50

/** Who calls, as Rust says it from the sign-in. Never what the agent sent. */
export const outsideCallerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  level: outsideLevelSchema,
})

export type OutsideCaller = z.infer<typeof outsideCallerSchema>

type OutsideTool = {
  name: string
  description: string
  schema: z.ZodType
  isReadOnly: boolean
  run: (input: unknown, caller: OutsideCaller) => Promise<unknown>
}

function outsideTool<Schema extends z.ZodType>(definition: {
  name: string
  description: string
  schema: Schema
  isReadOnly?: boolean
  run: (input: z.output<Schema>, caller: OutsideCaller) => Promise<unknown>
}): OutsideTool {
  const { schema, run, isReadOnly = false } = definition
  return {
    ...definition,
    isReadOnly,
    run: (input, caller) => {
      const parsed = schema.safeParse(input ?? {})
      if (!parsed.success) throw new Error(z.prettifyError(parsed.error))
      return run(parsed.data, caller)
    },
  }
}

const chatId = z.string().min(1).max(100)
const text = z.string().trim().min(1).max(100_000)
const waitSeconds = z
  .number()
  .int()
  .min(1)
  .max(MAX_WAIT_SECONDS)
  .default(MAX_WAIT_SECONDS)
  .describe("Seconds to wait, 45 at most. The work goes on after that.")
const project = z
  .string()
  .describe("A project's id, name or folder, from list_projects.")

/** The most an app may give what it starts, or nothing when it may only read. */
export function accessOf(level: OutsideLevel): Access | undefined {
  return level === "read" ? undefined : level
}

function mostAccess({ level }: OutsideCaller): Access {
  const most = accessOf(level)
  if (!most) throw new Error("The person let this app only read.")
  return most
}

/** The access a chat started by an outside app gets. Never more than the grant. */
export function chooseOutsideAccess(
  wanted: Access | undefined,
  level: OutsideLevel,
  /** Where it works, whose project can choose the access chats start with. */
  folder?: string
): Access {
  const most = mostAccess({ id: "", name: "", level })
  if (wanted && lowestAccess(wanted, most) !== wanted) {
    throw new Error(
      `The person let this app give chats ${JSON.stringify(most)} access at most, so it can't give ${JSON.stringify(wanted)}.`
    )
  }
  return wanted ?? lowestAccess(settingsFor(folder).access, most)
}

/** One of rcode's projects, by its id, name or one of its folders. */
export function findProject(wanted: string) {
  const { projects } = useProjectStore.getState()
  const name = wanted.trim().toLowerCase()
  const found = projects.find(
    (one) =>
      one.id === wanted ||
      one.name.toLowerCase() === name ||
      one.folders.includes(wanted)
  )
  if (found) return found
  const names = projects.map(({ name }) => name).join(", ")
  throw new Error(
    `rcode has no project ${JSON.stringify(wanted)}. It has: ${names || "none"}.`
  )
}

/** Chats started per app and request id, so a retry starts none. */
const started = new Map<string, string>()

function startedBefore(
  caller: OutsideCaller,
  requestId: string
): string | undefined {
  const known = started.get(`${caller.id}:${requestId}`)
  if (known && useChatStore.getState().chats[known]) return known
  return Object.values(useChatStore.getState().chats).find(({ turns }) => {
    const sender = turns[0]?.prompt?.sentBy
    return (
      sender?.kind === "outside" &&
      sender.id === caller.id &&
      sender.requestId === requestId
    )
  })?.id
}

async function readChat(id: string): Promise<Conversation> {
  await openChat(id)
  const chat = useChatStore.getState().chats[id]
  if (!chat) throw new Error("There is no chat with that id.")
  return chat
}

/** How a chat stands, said so an app knows when the person has to answer. */
function describeStatus(chat: Conversation) {
  const status = taskStatus(chat)
  return {
    status,
    waitsForPerson:
      status === "waiting"
        ? "Its agent waits for the person to answer in rcode. Tell them, and don't answer it yourself."
        : undefined,
  }
}

/** A chat an outside app may write to or stop. */
async function ownChat(id: string): Promise<Conversation> {
  const chat = await readChat(id)
  if (chat.archivedAt) throw new Error("That chat is archived.")
  if (chat.movedTo) {
    throw new Error(`That chat goes on on ${chat.movedTo.name} now.`)
  }
  if (isDelegate(chat) || chat.askedFrom) {
    throw new Error(
      "That chat is a task another agent handed out. Message or stop the chat it came from."
    )
  }
  return chat
}

export const outsideTools: readonly OutsideTool[] = [
  outsideTool({
    name: "list_projects",
    description:
      "Lists the person's projects in rcode, with their ids and folders. start_chat only works in one of these, or in none.",
    isReadOnly: true,
    schema: z.object({}),
    run: async () => ({
      projects: useProjectStore
        .getState()
        .projects.map(({ id, name, folders }) => ({ id, name, folders })),
    }),
  }),
  outsideTool({
    name: "list_models",
    description:
      "Lists the agents rcode runs, each with its models and efforts, and the most access this app may give a chat.",
    isReadOnly: true,
    schema: z.object({}),
    run: async (_input, caller) => ({
      providers: (await readProviders()).map(({ id, models, problem }) => ({
        provider: id,
        problem,
        models: models.map(({ cliId, name, efforts, isDefault }) => ({
          model: cliId,
          name,
          isDefault: isDefault || undefined,
          efforts: efforts.map(({ id }) => id),
        })),
      })),
      you: {
        app: caller.name,
        mayStartChats: caller.level !== "read",
        mostAccess: accessOf(caller.level),
      },
    }),
  }),
  outsideTool({
    name: "list_chats",
    description:
      "Lists the person's chats, the latest first: their ids, titles, projects and how they stand.",
    isReadOnly: true,
    schema: z.object({
      project: project.optional().describe("Only one project's chats."),
      query: z.string().optional().describe("Words its title has."),
      limit: z.number().int().min(1).max(MAX_LISTED).default(20),
    }),
    run: async ({ project, query, limit }) => {
      const folders = project ? findProject(project).folders : undefined
      const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
      const found = listChats()
        .filter(
          ({ archivedAt, folder, title }) =>
            !archivedAt &&
            (!folders || (folder && folders.includes(folder))) &&
            words.every((word) => title.toLowerCase().includes(word))
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      return {
        chats: found.slice(0, limit).map((chat) => ({
          chatId: chat.id,
          title: chat.title,
          project: projectOf(chat.folder)?.name ?? chat.folder,
          status: chat.activity ?? chat.status,
          branch: chat.branch,
          updatedAt: chat.updatedAt.toISOString(),
          taskOf: chat.delegation?.parentId,
        })),
        more: Math.max(0, found.length - limit) || undefined,
      }
    },
  }),
  outsideTool({
    name: "read_chat",
    description:
      "Reads the latest messages of a chat, what its agent answered, and whether it waits for the person.",
    isReadOnly: true,
    schema: z.object({
      chatId,
      messages: z.number().int().min(1).max(20).default(3),
    }),
    run: async ({ chatId, messages }) => {
      const chat = await readChat(chatId)
      return {
        chatId,
        title: chat.title,
        ...describeStatus(chat),
        messages: chat.turns.slice(-messages).map((turn) => ({
          sentAt: new Date(turn.startedAt).toISOString(),
          sentBy: turn.prompt?.sentBy?.title,
          message: clip(
            withLineComments(turn.prompt?.text ?? "", turn.prompt?.lineComments)
          ),
          model: turn.model.cliId,
          status: turn.status,
          answer: clip(
            turn.parts
              .flatMap((part) => (isWriting(part) ? [part.text] : []))
              .join("\n\n")
          ),
          error: turn.error,
        })),
        waiting: chat.queue.length || undefined,
      }
    },
  }),
  outsideTool({
    name: "wait_for_chat",
    description:
      "Waits a little for a chat's agent to finish or to need the person, then says how it stands and its last answer.",
    isReadOnly: true,
    schema: z.object({ chatId, waitSeconds }),
    run: async ({ chatId, waitSeconds }) => {
      await readChat(chatId)
      await waitForChat(chatId, waitSeconds * 1000)
      const chat = await readChat(chatId)
      const described = describeStatus(chat)
      return {
        chatId,
        ...described,
        answer: isOver(described.status)
          ? clip(finalAnswer(chat.turns.at(-1)))
          : undefined,
      }
    },
  }),
  outsideTool({
    name: "start_chat",
    description:
      "Starts a chat the person sees in rcode, with this app as its sender. Its agent knows nothing of your conversation, so put everything it needs in the prompt. Pass a clientRequestId, and the same one when you retry, so it starts once.",
    schema: z.object({
      prompt: text.describe("Its first message, with all it needs."),
      title: z.string().trim().min(1).max(120).optional(),
      project: project
        .optional()
        .describe(
          "Where it works, from list_projects. A chat without a project when left out."
        ),
      provider: agentIdSchema
        .optional()
        .describe(
          "From list_models. `openai` is Codex and `claude` is Claude Code. The person's default when left out."
        ),
      model: z.string().optional().describe("A model id that provider lists."),
      effort: z.string().optional().describe("One of that model's efforts."),
      access: z
        .enum(["ask", "edits", "full"])
        .optional()
        .describe(
          "What its agent may do without asking: `ask` first, `edits` to files, or `full`. Never more than this app may give."
        ),
      workspace: z
        .enum(["checkout", "worktree"])
        .optional()
        .describe(
          "The project's own checkout, or a new worktree. The person's preference when left out."
        ),
      clientRequestId: z
        .string()
        .min(1)
        .max(100)
        .optional()
        .describe("A key of yours, so calling again doesn't start it twice."),
    }),
    run: async (input, caller) => {
      const folder = input.project
        ? findProject(input.project).folders[0]
        : undefined
      const access = chooseOutsideAccess(input.access, caller.level, folder)
      const { clientRequestId: requestId } = input
      const before = requestId && startedBefore(caller, requestId)
      if (before) {
        const chat = await readChat(before)
        return { chatId: before, title: chat.title, isNew: false }
      }
      const { newChatDefault, newChatsIn } = settingsFor(folder)
      const agent: AgentId =
        input.provider ??
        newChatDefault?.model.agent ??
        usePreferences.getState().model?.agent ??
        "claude"
      const choice = await chooseListedModel(
        agent,
        input.model,
        input.effort,
        folder
      )
      // A retry that came in meanwhile found nothing above.
      const meanwhile = requestId && startedBefore(caller, requestId)
      if (meanwhile) return { chatId: meanwhile, isNew: false }
      const place = input.workspace ?? newChatsIn
      const id = startChat({
        title: input.title,
        folder,
        workspace:
          place === "worktree" ? { kind: "new" } : { kind: "checkout" },
        prompt: {
          ...choice,
          access,
          id: crypto.randomUUID(),
          text: input.prompt,
          attachments: [],
          sentBy: {
            kind: "outside",
            id: caller.id,
            title: caller.name,
            requestId,
          },
        },
      })
      if (requestId) started.set(`${caller.id}:${requestId}`, id)
      return {
        chatId: id,
        title: useChatStore.getState().chats[id]?.title,
        provider: choice.model.agent,
        model: choice.model.cliId,
        access,
        isNew: true,
      }
    },
  }),
  outsideTool({
    name: "send_to_chat",
    description:
      "Sends a message to a chat, after what its agent is doing. Only when the person asked you to. A chat that waits for the person is theirs to answer.",
    schema: z.object({ chatId, text }),
    run: async ({ chatId, text }, caller) => {
      const most = mostAccess(caller)
      const chat = await ownChat(chatId)
      if (taskStatus(chat) === "waiting") {
        throw new Error(
          "That chat's agent waits for the person to answer in rcode. Tell them instead."
        )
      }
      const last = chat.turns.findLast(({ prompt }) => prompt)?.prompt
      if (!last) throw new Error("That chat has no agent yet.")
      sendPrompt(
        chatId,
        chat.folder,
        {
          id: crypto.randomUUID(),
          text,
          attachments: [],
          model: last.model,
          effort: last.effort,
          // A message can't get more done there than this app may.
          access: lowestAccess(last.access, most),
          sentBy: { kind: "outside", id: caller.id, title: caller.name },
        },
        "queue"
      )
      return { chatId, ...describeStatus(await readChat(chatId)) }
    },
  }),
  outsideTool({
    name: "stop_chat",
    description:
      "Stops what a chat's agent is doing. Only when the person asked you to.",
    schema: z.object({ chatId }),
    run: async ({ chatId }, caller) => {
      mostAccess(caller)
      await ownChat(chatId)
      stop(chatId)
      return { chatId, ...describeStatus(await readChat(chatId)) }
    },
  }),
]

/** The tools as MCP describes them, for what an app may do. */
export function describeOutsideTools(level: OutsideLevel) {
  return outsideTools
    .filter(({ isReadOnly }) => isReadOnly || level !== "read")
    .map(({ name, description, schema, isReadOnly }) => {
      const { $schema: _, ...inputSchema } = z.toJSONSchema(schema, {
        io: "input",
      })
      return {
        name,
        description,
        inputSchema,
        annotations: {
          readOnlyHint: isReadOnly,
          destructiveHint: false,
          openWorldHint: false,
        },
      }
    })
}

/** Runs a tool for an outside app. */
export async function runOutsideTool(
  name: string,
  input: unknown,
  caller: OutsideCaller
): Promise<unknown> {
  const tool = outsideTools.find((one) => one.name === name)
  if (!tool) throw new Error("rcode has no tool with that name.")
  if (!tool.isReadOnly && caller.level === "read") {
    throw new Error("The person let this app only read.")
  }
  // The chats may still be on their way back after a restart.
  await startHistory().catch(() => undefined)
  return tool.run(input, caller)
}

const askedSchema = z.object({
  caller: outsideCallerSchema,
  tool: z.string().optional(),
  arguments: z.unknown().optional(),
})

/** Answers what Rust passes on from an outside app. */
export async function answerOutside(
  method: string,
  payload: unknown
): Promise<unknown> {
  const { caller, tool, arguments: input } = askedSchema.parse(payload)
  if (method === "tools") return { tools: describeOutsideTools(caller.level) }
  if (method !== "call" || !tool) throw new Error("rcode can't do that.")
  return runOutsideTool(tool, input, caller).then(
    (result) => ({ text: JSON.stringify(result, null, 2), isError: false }),
    (error: unknown) => ({ text: errorMessage(error), isError: true })
  )
}
