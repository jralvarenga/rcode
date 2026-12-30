import { isOver, taskStatus } from "@/lib/chat/delegates"
import { flushHistory, openChat, startHistory } from "@/lib/chat/history"
import { isMainBranch } from "@/lib/chat/opened-pull-request"
import { linkIssue, linkPullRequest } from "@/lib/chat/organize"
import {
  answer as answerRequest,
  receiveChat,
  sendPrompt,
  startChat,
  stop,
  useChatStore,
} from "@/lib/chat/store"
import { stopWatches } from "@/lib/chat/watches/runner"
import { fetchBranches } from "@/lib/chat/workspaces"
import {
  applyWork,
  fetchCapacity,
  fetchRepository,
  packWork,
  receiveWork,
} from "@/lib/computers/commands"
import { unpackFiles } from "@/lib/computers/files"
import { findPlace } from "@/lib/computers/place"
import {
  type Answer,
  type Method,
  type Payload,
  requests,
} from "@/lib/computers/requests"
import { answerSecret } from "@/lib/orchestration/secrets"
import { chooseListedModel, readProviders } from "@/lib/orchestration/targets"
import { settingsFor } from "@/lib/projects/settings"
import { useProjectStore } from "@/lib/projects/store"
import { allowedAccount } from "@/lib/secrets/one-password"
import { branchName } from "@/lib/worktrees/branch-name"
import { removeWorktree } from "@/lib/worktrees/commands"
import { makeWorktree } from "@/lib/worktrees/prepare"
import { draftWorkspace, workFolder } from "@/lib/worktrees/workspace"
import type { Conversation, Prompt, Workspace } from "@/models/chat"
import type { Work } from "@/models/computer"
import { turnSchema } from "@/models/history"

/** Shorter than any computer waits for an answer. */
const LONGEST_LOOK_MS = 20_000

/** Versions of a chat, which only this page knows. */
const page = crypto.randomUUID()
const versions = new WeakMap<Conversation, string>()
let nextVersion = 0
/** What is on its way in, so asking again doesn't do it twice. */
const arriving = new Map<string, Promise<{ chatId: string }>>()

/** Moves that must not come in anymore, since their chat went on there. */
const calledOff = new Set<string>()

/** Every method another computer can ask for (FR-RM-3). */
const methods: { [M in Method]: (input: Payload<M>) => Promise<Answer<M>> } = {
  describe,
  prepare,
  projectCapacity: async ({ place, target }) => {
    const folder = await findPlace(place)
    await chooseListedModel(
      target.provider,
      target.model,
      target.effort,
      folder
    )
    return fetchCapacity()
  },
  startProjectChat: (input) =>
    once(`project:${input.chatId}`, () => startProjectChat(input)).finally(() =>
      arriving.delete(`project:${input.chatId}`)
    ),
  findProjectChat: async ({ chatId, promptId }) => {
    // It can still be on its way in.
    await arriving.get(`project:${chatId}`)?.catch(() => undefined)
    return { isStarted: await hasPrompt(chatId, promptId) }
  },
  startTask: async (input) => {
    const { chatId } = input
    // From then on, the chat itself says that it came.
    await once(chatId, () => startTask(input)).finally(() =>
      arriving.delete(chatId)
    )
    return {}
  },
  sendTask,
  readTask,
  stopTask: async ({ chatId }) => {
    const chat = await findTask(chatId)
    if (!chat) return {}
    // Or what waits would start it again. Its secret cards close too.
    useChatStore.setState(({ chats }) => {
      const chat = chats[chatId]
      if (!chat) return {}
      const requests = chat.requests.filter(({ type }) => type !== "secret")
      return {
        chats: { ...chats, [chatId]: { ...chat, queue: [], requests } },
      }
    })
    stopWatches(chatId)
    stop(chatId)
    return {}
  },
  answerTask: async ({ chatId, requestId, reply }) => {
    const chat = await findTask(chatId)
    // Someone can have answered it here.
    if (chat?.requests.some(({ id }) => id === requestId)) {
      answerRequest(chatId, requestId, reply)
    }
    return {}
  },
  answerTaskSecret: async ({ chatId, requestId, values }) => {
    const chat = await findTask(chatId)
    const request = chat?.requests.find(
      (asked) => asked.type === "secret" && asked.id === requestId
    )
    // Someone can have answered it here.
    if (request?.type === "secret") {
      const allowed = Object.entries(values ?? {}).map(([name, value]) => [
        name,
        typeof value === "string"
          ? value
          : { ...value, account: allowedAccount(value.account) },
      ])
      await answerSecret(
        chatId,
        request,
        values ? Object.fromEntries(allowed) : undefined
      )
    }
    return {}
  },
  collectTask: async ({ chatId, since }) => {
    const chat = await findTask(chatId)
    const folder = chat && workFolder(chat)
    if (!folder) throw new Error("This task has no folder there.")
    return packWork(folder, { withChanges: true, since })
  },
  receiveChat: (input) =>
    once(input.chat.movedFrom.moveId, () => receive(input)),
  callOffMove: async ({ moveId, chatId }) => {
    // Another page can have taken it in.
    await openChat(chatId)
    const chat = Object.values(useChatStore.getState().chats).find(
      ({ movedFrom }) => movedFrom?.moveId === moveId
    )
    if (!chat) calledOff.add(moveId)
    return { chatId: chat?.id ?? null }
  },
}

/** Answers what another computer asked. */
export async function answerComputer(
  method: string,
  payload: unknown
): Promise<unknown> {
  if (!Object.hasOwn(methods, method)) {
    throw new Error("The rcode there is older. Update it and try again.")
  }
  const known = method as Method
  const input = requests[known].payload.safeParse(payload)
  if (!input.success) {
    throw new Error("The rcode there is of another version. Update both.")
  }
  // It can ask before the chats and projects are read.
  await startHistory()
  const run = methods[known] as (input: unknown) => Promise<unknown>
  return run(input.data)
}

function once(
  key: string,
  run: () => Promise<{ chatId: string }>
): Promise<{ chatId: string }> {
  const known = arriving.get(key)
  if (known) return known
  const arrival = run()
  arriving.set(key, arrival)
  arrival.catch(() => arriving.delete(key))
  return arrival
}

async function describe(): Promise<Answer<"describe">> {
  const { projects } = useProjectStore.getState()
  const [providers, repositories] = await Promise.all([
    readProviders(),
    Promise.all(
      projects.map(({ folders: [folder] }) =>
        folder ? fetchRepository(folder).catch(() => null) : null
      )
    ),
  ])
  return {
    projects: projects.map(({ name }, index) => ({
      name,
      repository: repositories[index] ?? null,
    })),
    providers: providers.map(({ id, problem, models }) => ({
      provider: id,
      problem,
      models: models.map(({ cliId, name, efforts }) => ({
        model: cliId,
        name,
        efforts: efforts.map(({ id }) => id),
      })),
    })),
  }
}

async function prepare({
  place,
  target,
}: Payload<"prepare">): Promise<Answer<"prepare">> {
  if (place) await findPlace(place)
  if (!target) return {}
  return chooseListedModel(target.provider, target.model, target.effort)
}

async function hasPrompt(chatId: string, promptId: string): Promise<boolean> {
  await openChat(chatId)
  const chat = useChatStore.getState().chats[chatId]
  return Boolean(chat?.turns.some(({ id }) => id === promptId))
}

/** Starts an ordinary project chat exactly once for the caller’s draft id. */
async function startProjectChat({
  chatId,
  place,
  prompt,
  files,
  pullRequest,
  issue,
  isAutomatic,
}: Payload<"startProjectChat">): Promise<Answer<"startProjectChat">> {
  if (await hasPrompt(chatId, prompt.id)) {
    await flushHistory()
    return { chatId }
  }
  const { chats, saved } = useChatStore.getState()
  if (chats[chatId] || saved[chatId]) {
    throw new Error("This chat id is already in use on that computer.")
  }
  const folder = await findPlace(place)
  const choice = await chooseListedModel(
    prompt.model.agent,
    prompt.model.cliId,
    prompt.effort,
    folder
  )
  const received = await unpackFiles({ ...prompt, ...choice }, chatId, files)
  // Nobody chose this computer, so nobody knows what is checked out here: it
  // starts from the default branch's latest commit instead.
  const workspace: Workspace = isAutomatic
    ? { kind: "new", isLocal: false }
    : draftWorkspace(folder, undefined, settingsFor(folder).newChatsIn)
  startChat({ chatId, folder, workspace, prompt: received })
  if (pullRequest) linkPullRequest(chatId, pullRequest)
  if (issue) linkIssue(chatId, issue)
  await flushHistory()
  return { chatId }
}

/** Reads the chat of a task that was handed to this computer. */
async function findTask(chatId: string): Promise<Conversation | undefined> {
  await openChat(chatId)
  const chat = useChatStore.getState().chats[chatId]
  return chat?.askedFrom && chat
}

async function startTask({
  chatId,
  title,
  prompt,
  askedFrom,
  place,
  work,
}: Payload<"startTask">): Promise<{ chatId: string }> {
  // It can have come before a restart.
  if (await findTask(chatId)) return { chatId }
  const folder = place && (await findPlace(place))
  const { worktreeBranchPrefix } = settingsFor(folder || undefined)
  const branch =
    folder &&
    work &&
    (await receiveWork(
      folder,
      work,
      branchName(title, worktreeBranchPrefix),
      false
    ))
  startChat({
    chatId,
    title,
    folder,
    workspace: branch
      ? { kind: "new", branch: branch.branch, isLocal: true }
      : { kind: "checkout" },
    askedFrom,
    prompt,
  })
  return { chatId }
}

async function sendTask({
  chatId,
  prompt,
  files,
}: Payload<"sendTask">): Promise<Answer<"sendTask">> {
  const chat = await findTask(chatId)
  if (!chat) throw new Error("This task isn’t there anymore.")
  const isKnown = [...chat.queue, ...chat.turns].some(
    ({ id }) => id === prompt.id
  )
  if (!isKnown) {
    const received = await unpackFiles(prompt, chatId, files)
    sendPrompt(chatId, chat.folder, received, "queue")
  }
  return {}
}

/** Names how a chat is now, so asking again only answers with news. */
function versionOf(chat: Conversation): string {
  const known = versions.get(chat)
  if (known) return known
  const version = `${page}-${++nextVersion}`
  versions.set(chat, version)
  return version
}

/** Waits until a chat isn't at a version anymore, or for a while. */
function waitForNews(chatId: string, version: string): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      const chat = useChatStore.getState().chats[chatId]
      if (chat && versionOf(chat) === version) return
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const unsubscribe = useChatStore.subscribe(look)
    const timer = setTimeout(() => {
      unsubscribe()
      resolve()
    }, LONGEST_LOOK_MS)
    look()
  })
}

async function readTask({
  chatId,
  version,
  from,
}: Payload<"readTask">): Promise<Answer<"readTask">> {
  // One that is still coming in isn't missing.
  await arriving.get(chatId)?.catch(() => undefined)
  if (!(await findTask(chatId))) return { state: "missing" }
  if (version) await waitForNews(chatId, version)
  const chat = useChatStore.getState().chats[chatId]
  if (!chat) return { state: "missing" }
  const now = versionOf(chat)
  if (now === version) return { state: "same" }
  const start = chat.turns.findIndex(({ id }) => id === from)
  return {
    state: "new",
    version: now,
    isOver: isOver(taskStatus(chat)),
    isPart: start >= 0,
    // Checked here too, which leaves out what only this page can use.
    turns: chat.turns
      .slice(Math.max(0, start))
      .map((turn) => turnSchema.parse(turn)),
    requests: chat.requests,
  }
}

/** Makes a chat of another computer this one's, with its work and files. */
async function receive({
  chat,
  files,
  place,
  work,
  goesOn,
}: Payload<"receiveChat">): Promise<{ chatId: string }> {
  await openChat(chat.id)
  const { chats, saved } = useChatStore.getState()
  const before = chats[chat.id]
  // One that comes back takes the place it left.
  const isFree = before ? Boolean(before.movedTo) : !saved[chat.id]
  const id = isFree ? chat.id : crypto.randomUUID()
  const folder = place && (await findPlace(place))
  const made =
    folder && work ? await unpack(folder, work, chat.title) : undefined
  const unpackPrompt = async <T extends { prompt?: Prompt }>(turn: T) =>
    turn.prompt
      ? { ...turn, prompt: await unpackFiles(turn.prompt, id, files) }
      : turn
  const turns = await Promise.all(chat.turns.map(unpackPrompt))
  const queue = await Promise.all(
    chat.queue.map((prompt) => unpackFiles(prompt, id, files))
  )
  if (calledOff.has(chat.movedFrom.moveId)) {
    await made?.remove()
    throw new Error("The move was called off.")
  }
  const now = new Date()
  receiveChat(
    {
      id,
      title: chat.title,
      isPinned: chat.isPinned,
      pullRequests: chat.pullRequests,
      issues: chat.issues,
      watches: chat.watches,
      movedFrom: chat.movedFrom,
      folder,
      ...made?.workspace,
      updatedAt: now,
      askedAt: chat.askedAt === undefined ? undefined : new Date(chat.askedAt),
      // Its pull request can be merged already, which would settle it.
      unsettledAt: now,
      isUnread: !goesOn,
      turns: turns.map((turn) => ({
        ...turn,
        // The computer it comes from notes what was done there.
        record: turn.record ?? { skip: true },
      })),
      queue,
      requests: [],
    },
    { goesOn, isNewWorktree: Boolean(made) }
  )
  return { chatId: id }
}

interface Unpacked {
  workspace: { worktree: string; branch: string }
  /** Takes it back, with its branch unless that was here before. */
  remove: () => Promise<void>
}

/** Makes a worktree here that is just as the work was left there. */
async function unpack(
  folder: string,
  work: Work,
  title: string
): Promise<Unpacked> {
  const { worktreeBranchPrefix } = settingsFor(folder)
  const branches = await fetchBranches(folder)
  const isOwn =
    work.branch && !isMainBranch(work.branch, branches?.main ?? null)
  const name =
    isOwn && work.branch ? work.branch : branchName(title, worktreeBranchPrefix)
  const { branch, isNew } = await receiveWork(folder, work, name, false)
  const made = await makeWorktree(folder, { branch, isLocal: true }, title)
  if (!made) throw new Error("Git doesn’t track that project there.")
  const remove = async () => {
    const options = { force: true, deleteBranch: isNew }
    await removeWorktree(folder, made.path, options).catch(() => undefined)
  }
  if (work.changes) {
    try {
      await applyWork(made.folder, work.changes)
    } catch (error) {
      await remove()
      throw error
    }
  }
  const workspace = { worktree: made.folder, branch: made.branch ?? branch }
  return { workspace, remove }
}
