import { z } from "zod"
import {
  clip,
  delegatesOf,
  finalAnswer,
  isDelegate,
  isOver,
  taskStatus,
} from "@/lib/chat/delegates"
import { openChat } from "@/lib/chat/history"
import { listChats } from "@/lib/chat/list"
import { usePreferences } from "@/lib/chat/preferences"
import { sendPrompt, startChat, stop, useChatStore } from "@/lib/chat/store"
import { fetchBranches } from "@/lib/chat/workspaces"
import { isWriting } from "@/lib/chat/written"
import { chooseAway, findComputer, listComputers } from "@/lib/computers/tasks"
import {
  cancelTask,
  changeDelegation,
  followTask,
  MAX_DELEGATES,
  markReported,
  startTask,
  taskResult,
  waitForChat,
} from "@/lib/orchestration/runner"
import { describeSchedule, nextRun } from "@/lib/orchestration/schedule"
import {
  deleteSchedule,
  getSchedule,
  run as runSchedule,
  saveSchedule,
  useScheduleStore,
} from "@/lib/orchestration/schedules"
import {
  MAX_PATIENCE_MS,
  patienceOf,
  requestSecret,
} from "@/lib/orchestration/secrets"
import {
  chooseAccess,
  chooseModel,
  lowestAccess,
  readProviders,
} from "@/lib/orchestration/targets"
import {
  type AgentTool,
  access,
  type Caller,
  chooseFolder,
  findFolders,
  id,
  project,
  projectOf,
  refuseUnasked,
  target,
  text,
  title,
  tool,
} from "@/lib/orchestration/tool"
import { workflowTools } from "@/lib/orchestration/workflow-tools"
import { publishPage } from "@/lib/pages/publish"
import { useProjectStore } from "@/lib/projects/store"
import { workFolder } from "@/lib/worktrees/workspace"
import type { Conversation, Workspace } from "@/models/chat"
import { type ScheduledTask, scheduleSchema } from "@/models/orchestration"

/** Longest a call may wait. CLIs give up on a tool after about a minute. */
const MAX_WAIT_SECONDS = 45
const MAX_NEW_CHATS = 20
const MAX_LISTED = 50
const MAX_SCHEDULES = 50
const MAX_SECRET_FIELDS = 8

const waitSeconds = z
  .number()
  .int()
  .min(1)
  .max(MAX_WAIT_SECONDS)
  .default(MAX_WAIT_SECONDS)
  .describe("Seconds to wait, 45 at most. The work goes on after that.")
const pageSource = z.object({
  html: z.string().min(1).max(512_000).optional().describe("Inline HTML."),
  path: z
    .string()
    .trim()
    .min(1)
    .max(4096)
    .optional()
    .describe("HTML file in this chat's workspace."),
})

/** Every tool rcode's agents have, after T3 Code's orchestrator tools. */
export const agentTools: readonly AgentTool[] = [
  tool({
    name: "html_preview",
    description:
      "Check a self-contained HTML page at chat widths before publishing it. Returns its height, visible text, and diagnostics.",
    isReadOnly: true,
    schema: pageSource,
    run: (input, { chat, turnId }) => publishPage(input, chat, turnId),
  }),
  tool({
    name: "html_render",
    description:
      "Publish an interactive page inline in the current reply. Supply html or path. Use inline CSS and JavaScript, with no external dependencies. Images can be embedded as data URLs or quoted absolute paths in this chat's workspace. Let content size itself and wrap on narrow screens. Use theme variables such as --background, --foreground, --border, --primary, and --chart-1.",
    isReadOnly: true,
    schema: pageSource.extend({ title }),
    run: (input, { chat, turnId }) => publishPage(input, chat, turnId),
  }),
  tool({
    name: "orchestrator_capabilities",
    description:
      "Lists the agents you can hand work to in rcode, with their models and efforts, the projects, and what you may do yourself. Call it once before your first delegate_task.",
    isReadOnly: true,
    schema: z.object({}),
    run: async (_input, { chat, own }) => ({
      you: {
        chatId: chat.id,
        provider: own.model.agent,
        model: own.model.cliId,
        effort: own.effort,
        access: own.access,
        project: projectOf(chat.folder)?.name,
        folder: workFolder(chat),
        branch: chat.branch,
      },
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
      projects: useProjectStore
        .getState()
        .projects.map(({ id, name, folders }) => ({ id, name, folders })),
      limits: {
        tasksAtOnce: MAX_DELEGATES,
        waitSeconds: MAX_WAIT_SECONDS,
        access: "A task gets your access, or less when you say so.",
      },
    }),
  }),
  tool({
    name: "delegate_task",
    description:
      "Hands one task to another agent, of any provider, in a chat of its own that the person can follow. It knows nothing of this chat, so put everything it needs in `task`. You're woken with its answer when it ends: don't wait or poll. For a subagent of your own provider and model, use your native tool.",
    schema: z.object({
      task: text.describe(
        "The whole brief: the goal, the files and decisions that matter, what done looks like, and what to answer with."
      ),
      title: title.optional().describe("A few words the person sees."),
      target: target.optional(),
      workspace: z
        .enum(["shared", "worktree"])
        .optional()
        .describe(
          "`shared` works in your folder, right for reading and reviewing, and is the default. `worktree` gets a git checkout of its own on a new branch, right when both of you edit. It starts from your branch's last commit, without what you haven't committed. On another computer, `worktree` is the default, and `shared` is that computer's own checkout of the project, without your commits."
        ),
      computer: z
        .string()
        .optional()
        .describe(
          "Another computer that does it, by its name or id from list_computers. Only when the person asks for it, or the work needs that computer. What it commits there comes back as a branch in your repository."
        ),
      mode: z
        .enum(["async", "wait"])
        .default("async")
        .describe(
          "`wait` returns the answer when it comes within waitSeconds, only for short tasks."
        ),
      waitSeconds,
      access: access
        .optional()
        .describe("What it may do without asking. Never more than you."),
      requestId: id
        .optional()
        .describe("A key of yours, so calling again doesn't start it twice."),
    }),
    run: async (input, { chat, turnId, own }) => {
      const { requestId } = input
      const known =
        requestId &&
        delegatesOf(useChatStore.getState(), chat.id).find(
          ({ delegation }) => delegation.requestId === requestId
        )
      if (known) return taskResult(await readChat(known.id))
      const { target = {}, access } = input
      const computer =
        input.computer === undefined
          ? undefined
          : await findComputer(input.computer)
      const choice = computer
        ? await chooseAway(computer, chat, own, { target, access })
        : {
            ...(await chooseModel(target, own)),
            access: chooseAccess(access, own.access),
          }
      const taskId = startTask({
        parent: chat,
        turnId,
        requestId,
        title: input.title,
        text: input.task,
        choice,
        workspace: computer
          ? { kind: "checkout" }
          : await taskWorkspace(chat, input.workspace ?? "shared"),
        away: computer && {
          computer,
          takesWork: Boolean(chat.folder) && input.workspace !== "shared",
        },
      })
      if (input.mode === "async") return taskResult(await readChat(taskId))
      return follow(taskId, input.waitSeconds, { chat, turnId })
    },
  }),
  tool({
    name: "list_computers",
    description:
      "Lists the person's other computers that rcode can hand tasks to, with the projects and the agents each has. Call it before a delegate_task with `computer`.",
    isReadOnly: true,
    schema: z.object({}),
    run: async () => ({ computers: await listComputers() }),
  }),
  tool({
    name: "task_status",
    description:
      "Reads how a task from delegate_task stands, and its answer once it's over. You're woken when it ends, so this isn't for waiting.",
    isReadOnly: true,
    schema: z.object({ taskId: id }),
    run: async ({ taskId }, { chat }) => {
      const task = await readTask(taskId, chat)
      const result = taskResult(task)
      markReported(taskId)
      return result
    },
  }),
  tool({
    name: "task_cancel",
    description:
      "Stops a task you handed out that is no longer needed. What it changed so far stays.",
    schema: z.object({ taskId: id }),
    run: async ({ taskId }, { chat }) => {
      await readTask(taskId, chat)
      cancelTask(taskId, true)
      return taskResult(await readChat(taskId))
    },
  }),
  tool({
    name: "create_chats",
    description:
      "Starts new chats of the person's own, listed in the sidebar. Only when they ask for new chats: work you need done is delegate_task. You aren't told how they end.",
    schema: z.object({
      chats: z
        .array(
          z.object({
            prompt: text.describe("Its first message, with all it needs."),
            title: title.optional(),
            target: target.optional(),
            project: project.optional(),
            workspace: z
              .enum(["checkout", "worktree"])
              .optional()
              .describe(
                "The project's own checkout, or a new worktree. The person's preference when left out."
              ),
            base: z
              .string()
              .optional()
              .describe("The branch a new worktree starts from."),
            access: access.optional(),
          })
        )
        .min(1)
        .max(MAX_NEW_CHATS),
    }),
    run: async ({ chats }, caller) => {
      refuseUnasked(caller)
      const { chat, own } = caller
      // All of them are checked before any starts.
      const planned = await Promise.all(
        chats.map(async (wanted) => ({
          wanted,
          folder: chooseFolder(wanted.project, chat),
          choice: {
            ...(await chooseModel(wanted.target ?? {}, own)),
            access: chooseAccess(wanted.access, own.access),
          },
        }))
      )
      return {
        chats: planned.map(({ wanted, folder, choice }) => {
          const place = wanted.workspace ?? usePreferences.getState().newChatsIn
          const chatId = startChat({
            title: wanted.title,
            folder,
            workspace:
              place === "worktree"
                ? { kind: "new", base: wanted.base }
                : { kind: "checkout" },
            prompt: {
              ...choice,
              id: crypto.randomUUID(),
              text: wanted.prompt,
              attachments: [],
              sentBy: { kind: "chat", id: chat.id, title: chat.title },
            },
          })
          return {
            chatId,
            title: useChatStore.getState().chats[chatId]?.title,
            provider: choice.model.agent,
            model: choice.model.cliId,
          }
        }),
      }
    },
  }),
  tool({
    name: "list_chats",
    description:
      "Lists the person's chats, the latest first: their ids, titles, projects and how they stand.",
    isReadOnly: true,
    schema: z.object({
      project: project
        .optional()
        .describe("Only one project's. Every chat when left out."),
      query: z.string().optional().describe("Words its title has."),
      limit: z.number().int().min(1).max(MAX_LISTED).default(20),
    }),
    run: async ({ project, query, limit }, { chat }) => {
      const folders = project && findFolders(project, chat)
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
        chats: found.slice(0, limit).map((found) => ({
          chatId: found.id,
          title: found.title,
          project: projectOf(found.folder)?.name ?? found.folder,
          status: found.activity ?? found.status,
          branch: found.branch,
          updatedAt: found.updatedAt.toISOString(),
          taskOf: found.delegation?.parentId,
          isYou: found.id === chat.id || undefined,
        })),
        more: Math.max(0, found.length - limit) || undefined,
      }
    },
  }),
  tool({
    name: "read_chat",
    description:
      "Reads the latest messages of a chat and what its agent answered.",
    isReadOnly: true,
    schema: z.object({
      chatId: id,
      messages: z.number().int().min(1).max(20).default(3),
    }),
    run: async ({ chatId, messages }) => {
      const chat = await readChat(chatId)
      return {
        chatId,
        title: chat.title,
        status: taskStatus(chat),
        messages: chat.turns.slice(-messages).map((turn) => ({
          sentAt: new Date(turn.startedAt).toISOString(),
          message: clip(turn.prompt?.text ?? ""),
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
  tool({
    name: "send_to_chat",
    description:
      "Sends a message to another chat, after what its agent is doing. Sent to a task you handed out, you're woken with its answer. For any other chat, only when the person asks.",
    schema: z.object({ chatId: id, text }),
    run: async ({ chatId, text }, { chat, own }) => {
      if (chatId === chat.id) throw new Error("That's this chat.")
      const other = await readChat(chatId)
      if (other.archivedAt) throw new Error("That chat is archived.")
      if (other.movedTo) {
        throw new Error(`That chat goes on on ${other.movedTo.name} now.`)
      }
      const last = other.turns.findLast(({ prompt }) => prompt)?.prompt
      if (!last) throw new Error("That chat has no agent yet.")
      if (other.delegation?.parentId === chat.id) {
        changeDelegation(chatId, { isPending: true, isCanceled: false })
      }
      sendPrompt(
        chatId,
        other.folder,
        {
          id: crypto.randomUUID(),
          text,
          attachments: [],
          model: last.model,
          effort: last.effort,
          // A message can't get more done there than its sender could.
          access: lowestAccess(last.access, own.access),
          sentBy: { kind: "chat", id: chat.id, title: chat.title },
        },
        "queue"
      )
      return { chatId, status: taskStatus(await readChat(chatId)) }
    },
  }),
  tool({
    name: "wait_for_chat",
    description:
      "Waits a little for a chat's agent to finish, or to need the person. Not for your own tasks, which wake you.",
    isReadOnly: true,
    schema: z.object({ chatId: id, waitSeconds }),
    run: async ({ chatId, waitSeconds }, { chat, turnId }) => {
      if (chatId === chat.id) throw new Error("That's this chat.")
      await readChat(chatId)
      return follow(chatId, waitSeconds, { chat, turnId })
    },
  }),
  tool({
    name: "stop_chat",
    description:
      "Stops the agent of another chat, only when the person asks. For a task you handed out, use task_cancel.",
    schema: z.object({ chatId: id }),
    run: async ({ chatId }, { chat }) => {
      if (chatId === chat.id) throw new Error("That's this chat.")
      await readChat(chatId)
      stop(chatId)
      return { chatId, status: taskStatus(await readChat(chatId)) }
    },
  }),
  tool({
    name: "schedule_task",
    description:
      "Schedules a prompt that rcode sends to an agent once or again and again, while rcode is open or its server runs. Only when the person asks for it. With `scheduleId` it changes one, leaving what you don't give as it is.",
    schema: z.object({
      scheduleId: id.optional(),
      title: title.optional(),
      prompt: text
        .optional()
        .describe("What the agent gets each time, with all it needs."),
      schedule: scheduleSchema.optional(),
      runsIn: z
        .enum(["newChat", "thisChat"])
        .optional()
        .describe(
          "A new chat each time, which is the default, or this one, to go on with what was said."
        ),
      project: project.optional(),
      workspace: z
        .enum(["checkout", "worktree"])
        .optional()
        .describe("Where new chats work. The project's checkout by default."),
      target: target.optional(),
      access: access.optional(),
      enabled: z.boolean().optional().describe("False pauses it."),
    }),
    run: async (input, caller) => {
      refuseUnasked(caller)
      const { chat, own } = caller
      const before = input.scheduleId
        ? findSchedule(input.scheduleId)
        : undefined
      const title = input.title ?? before?.title
      const prompt = input.prompt ?? before?.prompt
      const schedule = input.schedule ?? before?.schedule
      if (!title || !prompt || !schedule) {
        throw new Error("A new one needs a title, a prompt and a schedule.")
      }
      if (
        !before &&
        useScheduleStore.getState().tasks.length >= MAX_SCHEDULES
      ) {
        throw new Error(`There are ${MAX_SCHEDULES} already. Delete one first.`)
      }
      const base = before ?? own
      const model = input.target ? await chooseModel(input.target, own) : base
      const isEnabled = input.enabled ?? before?.isEnabled ?? true
      const chatId = input.runsIn
        ? input.runsIn === "thisChat"
          ? chat.id
          : undefined
        : before?.chatId
      const isMoved = !before || input.schedule || !before.isEnabled
      const nextRunAt = isEnabled
        ? isMoved
          ? nextRun(schedule, Date.now())
          : before.nextRunAt
        : undefined
      if (isEnabled && nextRunAt === undefined) {
        throw new Error("That time has passed.")
      }
      const task: ScheduledTask = {
        ...before,
        id: before?.id ?? crypto.randomUUID(),
        title,
        prompt,
        schedule,
        chatId,
        folder:
          input.project || !before
            ? chooseFolder(input.project, chat)
            : before.folder,
        inWorktree: input.workspace
          ? input.workspace === "worktree"
          : (before?.inWorktree ?? false),
        model: model.model,
        effort: model.effort,
        // Changing one can't get more done than its new author could.
        access: input.access
          ? chooseAccess(input.access, own.access)
          : lowestAccess(base.access, own.access),
        isEnabled,
        createdAt: before?.createdAt ?? Date.now(),
        nextRunAt,
        lastError: undefined,
      }
      await saveSchedule(task)
      return describeTask(task)
    },
  }),
  tool({
    name: "list_scheduled_tasks",
    description: "Lists the scheduled tasks, when each runs and how it went.",
    isReadOnly: true,
    schema: z.object({}),
    run: async () => ({
      schedules: useScheduleStore.getState().tasks.map(describeTask),
    }),
  }),
  tool({
    name: "run_scheduled_task",
    description:
      "Runs a scheduled task now, besides its schedule. Only when the person asks.",
    schema: z.object({ scheduleId: id }),
    run: async ({ scheduleId }, caller) => {
      refuseUnasked(caller)
      const task = findSchedule(scheduleId)
      chooseAccess(task.access, caller.own.access)
      return { chatId: await runSchedule(scheduleId) }
    },
  }),
  tool({
    name: "delete_scheduled_task",
    description:
      "Deletes a scheduled task for good. Only when the person asks.",
    schema: z.object({ scheduleId: id }),
    run: async ({ scheduleId }) => {
      const { title } = findSchedule(scheduleId)
      await deleteSchedule(scheduleId)
      return { deleted: title }
    },
  }),
  tool({
    name: "request_secret",
    description:
      'Asks the person for a key, token, password or code in a private card, so it never enters the chat. Open it, don\'t offer it. You get the path of a file only this user can read, to use inside a command, such as `sudo -S -p \'\' <command> < "<file>"` or `TOKEN="$(cat "<file>")" <command>`. You never see the value, and must not print it. When they take long, you\'re woken with the answer.',
    // The card is what asks.
    isReadOnly: true,
    isAlwaysLoaded: true,
    schema: z.object({
      label: title.describe("The card's title, such as `GitHub token`."),
      reason: z
        .string()
        .trim()
        .min(1)
        .max(1000)
        .describe("What it's for and where to get it. A link goes in `url`."),
      url: z
        .url({ protocol: /^https?$/ })
        .max(2000)
        .optional()
        .describe("The page to get it from, shown as a button."),
      placeholder: title.optional(),
      fields: z
        .array(
          z.object({
            name: z
              .string()
              .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/)
              .describe("Names its file in the answer."),
            label: title,
            placeholder: title.optional(),
            secret: z
              .boolean()
              .default(true)
              .describe("False shows what is typed, such as an email."),
            optional: z
              .boolean()
              .default(false)
              .describe("True when it can be left empty."),
          })
        )
        .min(1)
        .max(MAX_SECRET_FIELDS)
        .refine(
          (fields) =>
            new Set(fields.map(({ name }) => name)).size === fields.length,
          "Each field needs a name of its own."
        )
        .optional()
        .describe(
          "Several values in one card, such as an email and a password. Never ask for two in one field. Leave it out for a single value."
        ),
      timeoutMs: z
        .int()
        .min(1000)
        .max(MAX_PATIENCE_MS)
        .optional()
        .describe(
          "How long to wait for the answer before going on, 10 minutes when left out. You're woken with a later answer."
        ),
    }),
    run: async (
      { label, reason, url, placeholder, fields, timeoutMs },
      caller
    ) => {
      const { chat, turnId, own, signal } = caller
      if (!turnId) throw new Error("This chat has no reply in progress.")
      const patience = patienceOf(own.model.agent, timeoutMs)
      return requestSecret(
        chat.id,
        {
          turnId,
          label,
          reason,
          url,
          isSingle: !fields,
          fields: fields?.map(({ secret, optional, ...field }) => ({
            ...field,
            isVisible: !secret,
            isOptional: optional,
          })) ?? [{ name: "value", label, placeholder }],
        },
        patience,
        signal
      )
    },
  }),
  ...workflowTools,
]

/** Runs a tool for the chat whose agent called it. */
export async function runTool(
  chatId: string,
  name: string,
  input: unknown,
  signal?: AbortSignal
): Promise<unknown> {
  const tool = agentTools.find((tool) => tool.name === name)
  if (!tool) throw new Error("rcode has no tool with that name.")
  const chat = await readChat(chatId)
  // One that works on a task does it itself, so work can't multiply.
  if (isDelegate(chat) || chat.askedFrom) {
    throw new Error("You were handed a task yourself. Do the work in it.")
  }
  const last = chat.turns.findLast(({ prompt }) => prompt)
  if (!last?.prompt) throw new Error("This chat has no message yet.")
  const { model, effort, access } = last.prompt
  return tool.run(input, {
    chat,
    turnId: chat.turns.at(-1)?.id,
    own: { model, effort, access },
    signal,
  })
}

async function readChat(chatId: string): Promise<Conversation> {
  await openChat(chatId)
  const chat = useChatStore.getState().chats[chatId]
  if (!chat) throw new Error("There is no chat with that id.")
  return chat
}

async function readTask(
  taskId: string,
  parent: Conversation
): Promise<Conversation> {
  const task = await readChat(taskId)
  if (task.delegation?.parentId !== parent.id) {
    throw new Error("That isn't a task you handed out.")
  }
  return task
}

/** Waits for a chat for a while, then says how it stands. */
async function follow(
  chatId: string,
  seconds: number,
  caller: Pick<Caller, "chat" | "turnId">
): Promise<unknown> {
  const { delegation } = await readChat(chatId)
  if (delegation?.parentId === caller.chat.id) {
    await followTask(chatId, seconds * 1000, () => {
      const last = useChatStore.getState().chats[caller.chat.id]?.turns.at(-1)
      return last?.id === caller.turnId && last?.status === "running"
    })
  } else await waitForChat(chatId, seconds * 1000)
  const chat = await readChat(chatId)
  if (delegation) return taskResult(chat)
  return {
    chatId,
    status: taskStatus(chat),
    answer: isOver(taskStatus(chat))
      ? clip(finalAnswer(chat.turns.at(-1)))
      : undefined,
  }
}

/** Where a task works: next to the agent that hands it out, or on its own. */
async function taskWorkspace(
  chat: Conversation,
  wanted: "shared" | "worktree"
): Promise<Workspace> {
  if (wanted === "shared") {
    return chat.worktree
      ? { kind: "worktree", path: chat.worktree, branch: chat.branch }
      : { kind: "checkout" }
  }
  const folder = workFolder(chat)
  const branches = folder && (await fetchBranches(folder).catch(() => null))
  if (!branches) {
    throw new Error("Git doesn't track this folder, so use `shared`.")
  }
  return { kind: "new", base: branches.current ?? undefined, isLocal: true }
}

function findSchedule(id: string): ScheduledTask {
  const task = getSchedule(id)
  if (!task) throw new Error("There is no scheduled task with that id.")
  return task
}

function describeTask(task: ScheduledTask): Record<string, unknown> {
  const at = (time: number | undefined) =>
    time === undefined ? undefined : new Date(time).toISOString()
  return {
    scheduleId: task.id,
    title: task.title,
    prompt: clip(task.prompt, 500),
    runs: describeSchedule(task.schedule),
    schedule: task.schedule,
    runsIn: task.chatId ? { chatId: task.chatId } : "newChat",
    project: projectOf(task.folder)?.name ?? task.folder,
    provider: task.model.agent,
    model: task.model.cliId,
    access: task.access,
    enabled: task.isEnabled,
    nextRunAt: at(task.nextRunAt),
    lastRunAt: at(task.lastRunAt),
    lastChatId: task.lastChatId,
    lastError: task.lastError,
  }
}
