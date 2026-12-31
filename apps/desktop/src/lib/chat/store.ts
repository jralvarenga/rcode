import { z } from "zod"
import { create } from "zustand"
import { connectedReviewServers } from "@/lib/accounts/self-hosted"
import { keyRevision } from "@/lib/agents/key-revision"
import {
  answerRequest,
  attachSession,
  closeSession,
  interruptTurn,
  listSessions,
  noteSessionSaved,
  type OpenSessions,
  openSession,
  sendTurn,
  undoChanges,
} from "@/lib/agents/session"
import {
  copyAttachment,
  copyFile,
  discardAttachment,
} from "@/lib/chat/attachments"
import { listEdits } from "@/lib/chat/changes"
import { dropCheckpoints, saveCheckpoint } from "@/lib/chat/checkpoints"
import { applyEvents, endTurn, loseAgent, startTurn } from "@/lib/chat/events"
import { withHandoff } from "@/lib/chat/handoff"
import { isLimited } from "@/lib/chat/limits"
import { keptMentions } from "@/lib/chat/mentions"
import { isBeforeMove, moveNote } from "@/lib/chat/moves"
import {
  findOpenedPullRequest,
  isMainBranch,
} from "@/lib/chat/opened-pull-request"
import { resolveEffort } from "@/lib/chat/options"
import { toOutgoing } from "@/lib/chat/outgoing"
import { usePreferences } from "@/lib/chat/preferences"
import { addLink, isSamePullRequest } from "@/lib/chat/pull-request-links"
import {
  pullRequestOptions,
  refreshPullRequests,
} from "@/lib/chat/pull-requests"
import { clearSuggestion, noteSuggestion } from "@/lib/chat/suggestions"
import { keepTab } from "@/lib/chat/tabs"
import { type Branches, fetchBranches } from "@/lib/chat/workspaces"
import { awayAgent } from "@/lib/computers/away"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import { mcpRevision } from "@/lib/mcp/revision"
import { findDescription } from "@/lib/projects/description"
import {
  findProject,
  folderProject,
  otherFolders,
} from "@/lib/projects/projects"
import { settingsFor } from "@/lib/projects/settings"
import { useProjectStore } from "@/lib/projects/store"
import { queryClient } from "@/lib/query-client"
import {
  folderChatOf,
  SIDE_TITLE,
  sideContext,
  sideNote,
} from "@/lib/side-chats/context"
import { restoreWorktree } from "@/lib/worktrees/commands"
import { makeWorktree, setUpWorktree } from "@/lib/worktrees/prepare"
import { placeOf, workFolder } from "@/lib/worktrees/workspace"
import type {
  SessionAnswer,
  SessionEvent,
  SessionSettings,
} from "@/models/agents/session"
import type {
  AgentId,
  ChatAttachment,
  ChatSummary,
  Comparison,
  Conversation,
  Draft,
  Prompt,
  Workspace,
} from "@/models/chat"
import type { AskedFrom, AwayTask } from "@/models/computer"
import type { LiveChat } from "@/models/history"
import type { Delegation } from "@/models/orchestration"
import type { Watch } from "@/models/watch"

type ChatStore = {
  /** The chats opened since rcode started, with their messages. */
  chats: Record<string, Conversation>
  /** Every chat saved before that. Opening one reads its messages. */
  saved: Record<string, ChatSummary>
  /** What was written but not sent, by chat. */
  drafts: Record<string, Draft>
  /** The chat that `/` writes. It becomes a real one with its first message. */
  draftId: string
  /** Whether what was saved is listed already. */
  isListed: boolean
  /** Why chats can't be read or saved right now. */
  historyError?: string
}

/** Every chat. They live outside the pages, so an agent keeps working while
 * another page is open. `history.ts` keeps them on this computer. */
export const useChatStore = create<ChatStore>()(() => ({
  chats: {},
  saved: {},
  drafts: {},
  draftId: crypto.randomUUID(),
  isListed: false,
}))

type LiveCommands = {
  agent: AgentId
  items: import("@/models/agents/extras").AgentCommand[]
}
const useCommandCatalog = create<Record<string, LiveCommands | undefined>>()(
  () => ({})
)

/** Reads only commands advertised by the CLI selected for this composer. */
export function useSessionCommands(chatId: string, agent: AgentId | undefined) {
  return useCommandCatalog((state) =>
    state[chatId]?.agent === agent ? state[chatId]?.items : undefined
  )
}

/** Discards a command catalog when its native session is replaced. */
function clearSessionCommands(chatId: string): void {
  useCommandCatalog.setState((state) => {
    if (!state[chatId]) return state
    const { [chatId]: _, ...remaining } = state
    return remaining
  }, true)
}

type Connection = {
  /** Names its session, for the page that goes on with it. */
  session: string
  /** The last batch of its events that is in the chat. */
  seq: number
  agent: AgentId
  folder: string | undefined
  /** The git worktree of that folder it works in, when it isn't there. */
  worktree: string | undefined
  /** The rest of its project's folders, where it may work too. */
  otherFolders: string[]
  /** Whether it was told about its project. */
  knowsProject?: boolean
  contextMap?: string
  /** Whether it predicts the next message after each reply. */
  suggests: boolean
  /** The MCP servers it started with. */
  mcpRevision: number
  /** Counts the changes of its API keys, which it reads when it starts. */
  keyRevision: number
  opened: Promise<void>
  isOpen?: boolean
  /** The id the agent's CLI gave the conversation. */
  nativeId?: string
  /** Whether the agent knows what was said before. */
  informed: boolean
  watchInstructions?: boolean
  /** Whether it must be replaced before the next message. */
  isStale?: boolean
  /** Whether its edits were taken back, which it hasn't been told. */
  hasUndone?: boolean
  /** The branch its folder was on when it last worked. */
  branch?: string
}

const connections = new Map<string, Connection>()
/** Messages that haven't reached their agent, so stopping them is local. */
const undelivered = new Set<string>()
/** Messages their agent hasn't started on. Stopping it now could lose them. */
const unread = new Set<string>()
/** Waiting messages that stop the agent as soon as nothing gets lost. */
const steering = new Set<string>()
/** The reply each chat's last steering stopped, so none is stopped twice. */
const steered = new Map<string, string>()
/** The worktrees being made, by chat, so stopping doesn't make another. */
const making = new Map<string, Promise<void>>()
/** A project's scripts can take minutes, and the next page waits 12 seconds. */
const WORKTREE_PATIENCE_MS = 6000
/** What went wrong setting up a chat's worktree, until its agent knows. */
const setupNotes = new Map<string, string>()
/** Follow-ups being edited, which wait until the edit ends. */
const editing = new Set<string>()
/** Chats whose files are being put back, so no agent works in them. */
const held = new Set<string>()
/** The messages sent again and the tries they take the place of. */
const retried = new Map<string, string>()
const pending = new Map<string, { events: SessionEvent[]; seq: number }>()
let frame: { cancel: () => void } | undefined

/** What the page before this one left running, once it's known. */
let left: OpenSessions | undefined
let letAgentsStart: () => void = () => undefined
/** No agent starts before the ones that are running are taken over. */
const ready = new Promise<void>((resolve) => {
  letAgentsStart = resolve
})

function update(
  chatId: string,
  change: (chat: Conversation) => Conversation
): void {
  useChatStore.setState(({ chats }) => {
    const chat = chats[chatId]
    if (!chat) return {}
    const next = change(chat)
    return next === chat ? {} : { chats: { ...chats, [chatId]: next } }
  })
}

function getChat(chatId: string): Conversation | undefined {
  return useChatStore.getState().chats[chatId]
}

export function isRunning(chat: Conversation | undefined): boolean {
  return chat?.turns.at(-1)?.status === "running"
}

/** Applies everything that arrived since the last frame in one render. */
function flush(): void {
  frame?.cancel()
  frame = undefined
  const batches = [...pending]
  pending.clear()
  const now = Date.now()
  for (const [chatId, { events, seq }] of batches) {
    const connection = connections.get(chatId)
    // Saved along with what these change, so neither is without the other.
    if (connection) connection.seq = seq
    // A new session is told what was said, which the old one can't recall.
    if (events.some(({ type }) => type === "forgotten")) {
      forgetAgent(chatId)
    }
    const commands = events.findLast((event) => event.type === "commands")
    const agent = connections.get(chatId)?.agent
    if (commands && agent) {
      useCommandCatalog.setState({
        [chatId]: { agent, items: commands.commands },
      })
    }
    if (events.some(({ type }) => type === "closed"))
      clearSessionCommands(chatId)
    update(chatId, (chat) => applyEvents(chat, events, now))
    if (events.some(({ type }) => type === "turnStarted")) {
      clearSuggestion(chatId)
    }
    noteSuggestion(chatId, getChat(chatId), events)
    const end = events.findLast(({ type }) => type === "turnEnded")
    if (!end && events.some(({ type }) => type === "turnStarted")) {
      const last = getChat(chatId)?.turns.at(-1)
      if (last) unread.delete(last.id)
      steerNext(chatId)
    }
    if (end?.type !== "turnEnded") continue
    steered.delete(chatId)
    const ended = getChat(chatId)?.turns.at(-1)
    if (ended) unread.delete(ended.id)
    // A person who stopped it knows how it ended.
    if (end.outcome !== "interrupted") markUnread(chatId)
    void noteWork(chatId)
    sendNext(chatId)
  }
}

/** Shows that a reply came in. The page clears it when someone is looking. */
function markUnread(chatId: string): void {
  update(chatId, (chat) => ({ ...chat, isUnread: true }))
}

/** Keeps where the agent's work went, to find its pull request. */
async function noteWork(chatId: string): Promise<void> {
  const chat = getChat(chatId)
  const folder = chat && workFolder(chat)
  if (!folder) {
    // It can have linked ones, which its agent may have merged.
    refreshPullRequests()
    return
  }
  const opened = findOpenedPullRequest(
    chat.turns.at(-1)?.parts ?? [],
    connectedReviewServers()
  )
  if (opened) {
    update(chatId, (chat) => ({
      ...chat,
      pullRequests: addLink(chat.pullRequests, opened),
    }))
  }
  const branches = await fetchBranches(folder).catch(() => null)
  if (branches) noteBranch(chatId, branches)
  refreshPullRequests(chat.folder)
}

/** Keeps the branch a chat works on, and the pull request of the one it left. */
function noteBranch(
  chatId: string,
  { current, main }: Pick<Branches, "current" | "main">
): void {
  const chat = getChat(chatId)
  if (!chat || !current) return
  const connection = connections.get(chatId)
  if (connection) connection.branch = current
  const left = chat.branch
  // Going back to the main branch doesn't undo the work on another.
  if (left === current || (left && isMainBranch(current, main))) return
  update(chatId, (chat) => ({ ...chat, branch: current }))
  if (left && !isMainBranch(left, main)) void keepPullRequest(chatId, left)
}

/**
 * Shows the branch the person just made where a chat works, so what is read of
 * it is the new one's. Its agent is told with the next message.
 */
export function showNewBranch(chatId: string, branch: string): void {
  const left = getChat(chatId)?.branch
  const connection = connections.get(chatId)
  if (connection) connection.branch ??= left
  update(chatId, (chat) => ({ ...chat, branch }))
  if (left && left !== branch && !isMainBranch(left, null)) {
    void keepPullRequest(chatId, left)
  }
}

/** Links the pull request of a branch, so a chat can have one of each. */
async function keepPullRequest(
  chatId: string,
  branch: string,
  folder = getChat(chatId)?.folder
): Promise<void> {
  const found = await queryClient
    .fetchQuery(pullRequestOptions(folder, branch))
    .catch(() => null)
  if (!found) return
  update(chatId, (chat) =>
    // One the person took off stays off.
    chat.pullRequests?.some(({ url }) => isSamePullRequest(url, found.url))
      ? chat
      : {
          ...chat,
          pullRequests: [...(chat.pullRequests ?? []), { url: found.url }],
        }
  )
}

/** Makes the next message start a new session, told what was said so far. */
function forgetAgent(chatId: string): void {
  connections.delete(chatId)
  clearSessionCommands(chatId)
  update(chatId, (chat) =>
    chat.thread ? { ...chat, thread: undefined } : chat
  )
}

/**
 * Moves a chat to another checkout of its project. Its agent can't change the
 * folder it runs in, so another one takes over with the next message.
 */
export function moveChat(chatId: string, worktree: string | undefined): void {
  const chat = getChat(chatId)
  if (!chat || chat.worktree === worktree) return
  if (isRunning(chat)) {
    throw new Error("The agent is working. Stop it first.")
  }
  endSession(chatId)
  forgetAgent(chatId)
  update(chatId, (chat) => ({ ...chat, worktree }))
}

/**
 * Moves a chat to another project's folder, or to none, in its main checkout.
 * No CLI can take its conversation to another folder, so another session takes
 * over with the next message, told what was said. The branch and worktree were
 * the old project's, and stay there with their files.
 */
export function relocateChat(chatId: string, folder: string | undefined): void {
  const chat = getChat(chatId)
  if (!chat || chat.folder === folder) return
  if (isRunning(chat)) {
    throw new Error("The agent is working. Stop it first.")
  }
  endSession(chatId)
  forgetAgent(chatId)
  // Its copies of files only fit the worktree it leaves, and nothing would
  // delete them there once the chat is somewhere else.
  dropCheckpoints(chat)
  // Its branch stays behind, and with it the only way to its pull request.
  if (chat.branch && !isMainBranch(chat.branch, null)) {
    void keepPullRequest(chatId, chat.branch, chat.folder)
  }
  update(chatId, (chat) => ({
    ...chat,
    folder,
    worktree: undefined,
    newWorktree: undefined,
    branch: undefined,
    projectMoves: [
      ...(chat.projectMoves ?? []),
      {
        at: Date.now(),
        from: chat.folder,
        fromWorktree: chat.worktree,
        to: folder,
      },
    ],
  }))
}

/** Keeps which conversation to go on with after a restart. */
function rememberAgent(chatId: string, connection: Connection): void {
  const {
    agent,
    nativeId: id,
    informed,
    hasUndone,
    watchInstructions,
  } = connection
  // One that hasn't read the chat has nothing to go on with.
  if (!informed) return
  update(chatId, (chat) => ({
    ...chat,
    thread: id ? { agent, id, hasUndone, watchInstructions } : undefined,
  }))
}

function receive(chatId: string, events: SessionEvent[], seq: number): void {
  const waiting = pending.get(chatId)
  if (waiting) {
    waiting.events.push(...events)
    waiting.seq = seq
  } else {
    pending.set(chatId, { events: [...events], seq })
  }
  if (frame) return
  // A hidden window gets no frames, but its agents still make progress.
  const request = requestAnimationFrame(flush)
  const timer = setTimeout(flush, 100)
  frame = {
    cancel: () => {
      cancelAnimationFrame(request)
      clearTimeout(timer)
    },
  }
}

/** Takes what a chat's agent said, unless another agent took its place. */
function receiveFrom(chatId: string, connection: Connection) {
  return (events: SessionEvent[], seq: number): void => {
    if (connections.get(chatId) !== connection) return
    const ready = events.findLast(({ type }) => type === "ready")
    if (ready?.type === "ready") {
      connection.nativeId = ready.nativeId
      rememberAgent(chatId, connection)
    }
    receive(chatId, events, seq)
  }
}

/** A project's folder, and the worktree of it that is worked in, if any. */
type Workplace = Pick<ChatSummary, "folder" | "worktree" | "branch">
export type SessionChoice = Pick<Prompt, "model" | "effort" | "access">

/** What a CLI is told about a model and how to use it. */
export function toSettings({
  model,
  effort,
  access,
  mode,
}: SessionChoice & Pick<Prompt, "mode">): SessionSettings {
  const option = model.efforts.find(({ id }) => id === effort)
  return {
    // Some CLIs have a model id per effort instead of a setting.
    model: option?.modelId ?? model.cliId,
    effort: option && !option.modelId ? option.id : null,
    access,
    // A goal is work like any other.
    mode: mode === "goal" ? undefined : mode,
  }
}

/** Returns the chat's agent, starting it when it isn't the one asked for. */
function connect(
  chatId: string,
  { folder, worktree, branch }: Workplace,
  choice: SessionChoice
): Connection {
  const { agent } = choice.model
  const current = connections.get(chatId)
  const others = otherFolders(useProjectStore.getState().projects, folder)
  const suggests = usePreferences.getState().suggestions
  const isSame =
    current?.agent === agent &&
    current.folder === folder &&
    current.worktree === worktree &&
    !current.isStale
  if (
    isSame &&
    current.otherFolders.join("\n") === others.join("\n") &&
    current.suggests === suggests &&
    current.mcpRevision === mcpRevision() &&
    current.keyRevision === keyRevision(agent)
  ) {
    return current
  }
  // One at a time, or the agent that opens last could be the one left behind.
  const before = current ? current.opened.catch(() => undefined) : ready
  // The same agent goes on when only its project's folders, its MCP servers,
  // its API keys or suggestions changed.
  const thread = !current || isSame ? getChat(chatId)?.thread : undefined
  const known = thread?.agent === agent ? thread : undefined
  const connection: Connection = {
    session: crypto.randomUUID(),
    seq: 0,
    agent,
    folder,
    worktree,
    otherFolders: others,
    suggests,
    mcpRevision: mcpRevision(),
    keyRevision: keyRevision(agent),
    nativeId: known?.id,
    informed: Boolean(known),
    watchInstructions: known?.watchInstructions,
    hasUndone: known?.hasUndone,
    opened: before.then(async () => {
      if (folder && worktree) {
        const isRestored = await restoreWorktree(folder, worktree, branch)
        if (isRestored) await setUp(chatId, folder, worktree)
      }
      await openSession({
        chatId,
        session: connection.session,
        provider: agent,
        folder: worktree ?? folder,
        // A side chat without a project works where its chat does.
        folderOf: folderChatOf(getChat(chatId) ?? { id: chatId, folder }),
        otherFolders: others,
        settings: toSettings(choice),
        resume: known?.id,
        suggests,
        // Its chat's agent is often at work in the same folder, and following
        // both would make neither's changes sure.
        followsChanges: !getChat(chatId)?.sideOf,
        // One that was handed a task does it itself, and can only ask the
        // person for a secret it needs.
        tools: isHandedTask(getChat(chatId)) ? "secrets" : "all",
        hasServers: true,
        onEvents: receiveFrom(chatId, connection),
      })
    }),
  }
  // Reported with the message that needs it.
  connection.opened.then(
    () => {
      connection.isOpen = true
    },
    () => undefined
  )
  clearSessionCommands(chatId)
  connections.set(chatId, connection)
  if (current) update(chatId, (chat) => loseAgent(chat, Date.now()))
  return connection
}

/** What the page that has the chat next needs to go on with its agent. */
export function describeLive(chatId: string): LiveChat | undefined {
  const chat = getChat(chatId)
  const connection = connections.get(chatId)
  const last = chat?.turns.at(-1)?.id
  const isKnown = connection && !connection.isStale
  const isWaiting = last !== undefined && undelivered.has(last)
  if (!left || !chat || (!isKnown && !isWaiting)) return undefined
  const live: LiveChat = {
    run: left.run,
    undelivered: isWaiting ? last : undefined,
    unread: last !== undefined && unread.has(last) ? last : undefined,
    steering: chat.queue.flatMap(({ id }) => (steering.has(id) ? [id] : [])),
    steered: steered.get(chatId),
    setupNote: setupNotes.get(chatId),
    requests: chat.requests,
  }
  if (!isKnown) return live
  const { session: id, opened, isOpen, isStale, ...known } = connection
  return { ...live, session: { id, ...known } }
}

/** Lets a session forget what is saved with its chat. */
export function noteSaved(chatId: string, live: LiveChat | undefined): void {
  if (!live?.session) return
  const { id: session, seq } = live.session
  // It only holds on to more until the next one.
  noteSessionSaved({ chatId, session }, seq).catch(() => undefined)
}

/** Lists the agents that go on from the page before this one. */
export async function findAgents(): Promise<string[]> {
  left = await listSessions()
  return left.sessions.map(({ chatId }) => chatId)
}

/**
 * Goes on with a chat right where the page before this one was: with its agent,
 * what it said since, and a message that was still on its way. Returns false
 * when there is nothing to go on with, and then the chat isn't shown yet.
 */
export async function takeOver(
  chat: Conversation,
  live: LiveChat
): Promise<boolean> {
  if (!left || live.run !== left.run) return false
  const { id: chatId } = chat
  const last = chat.turns.at(-1)
  const isWaiting =
    last?.status === "running" && live.undelivered === last.id && last.prompt
  const session = left.sessions.find(
    (open) => open.chatId === chatId && open.session === live.session?.id
  )
  const show = () => {
    for (const id of live.steering) steering.add(id)
    if (live.steered) steered.set(chatId, live.steered)
    if (live.setupNote) setupNotes.set(chatId, live.setupNote)
    if (live.unread) unread.add(live.unread)
    useChatStore.setState(({ chats }) => ({
      chats: { ...chats, [chatId]: { ...chat, requests: live.requests } },
    }))
  }
  if (!live.session || !session) {
    if (!isWaiting) return false
    show()
    dispatch(chatId, isWaiting)
    return true
  }
  const { id, ...known } = live.session
  const connection: Connection = {
    folder: undefined,
    worktree: undefined,
    ...known,
    session: id,
    opened: Promise.resolve(),
    isOpen: true,
  }
  connections.set(chatId, connection)
  // What comes in before it's shown waits for the frame after.
  const early: [SessionEvent[], number][] = []
  let isShown = false
  const receiveNow = receiveFrom(chatId, connection)
  const attached = await attachSession(session, known.seq, (events, seq) => {
    if (isShown) receiveNow(events, seq)
    else early.push([events, seq])
  }).catch(() => null)
  if (!attached) {
    connections.delete(chatId)
    // Its agent got the message, and nobody knows what it did since.
    if (!isWaiting) return false
    show()
    dispatch(chatId, isWaiting)
    return true
  }
  left.sessions = left.sessions.filter((open) => open !== session)
  show()
  isShown = true
  for (const [events, seq] of early) receiveNow(events, seq)
  // The page before can have left right between the two.
  const isMissing =
    last?.status === "running" && last.prompt && attached.lastTurn !== last.id
  if (isMissing && last.prompt) dispatch(chatId, last.prompt)
  else steerNext(chatId)
  return true
}

/** Ends the agents nobody took over, and lets others start. */
export async function closeLeftAgents(): Promise<void> {
  const sessions = left?.sessions ?? []
  await Promise.all(
    sessions.map(({ chatId }) => closeSession(chatId).catch(() => undefined))
  )
  letAgentsStart()
}

/**
 * Brings every chat with an agent up to date, for the page that has them next,
 * and has them saved.
 */
export async function settleChats(): Promise<void> {
  // Git goes on making them, and the next page would make others.
  await Promise.race([
    Promise.allSettled(making.values()),
    new Promise((resolve) => setTimeout(resolve, WORKTREE_PATIENCE_MS)),
  ])
  flush()
  for (const chatId of connections.keys()) {
    update(chatId, (chat) => ({ ...chat }))
  }
}

/** Starts the agent while the message is still being written. */
export function warmUp(
  chatId: string,
  workplace: Workplace,
  choice: SessionChoice
): void {
  const chat = getChat(chatId)
  // One that waits for its worktree has nowhere to start yet.
  if (isRunning(chat) || chat?.newWorktree || chat?.away) return
  connect(chatId, workplace, choice)
}

/**
 * Sends a message. While the agent works, it stops the agent first or waits
 * for it to finish: whichever is chosen in Settings, unless `followUp` says.
 * `workspace` is the checkout a new chat works in.
 */
export function sendPrompt(
  chatId: string,
  folder: string | undefined,
  prompt: Prompt,
  followUp = settingsFor(folder).followUps,
  workspace?: Workspace
): void {
  // A chat being worked in is kept, like an edited file in VS Code.
  keepTab(chatId)
  const chat = getChat(chatId)
  // It would only hit the limit again, and call off what was planned for it.
  if (chat && isLimited(chat.limit) && (prompt.watch || prompt.sentBy)) {
    update(chatId, (chat) => ({ ...chat, queue: [...chat.queue, prompt] }))
    return
  }
  if (held.has(chatId)) {
    update(chatId, (chat) => ({ ...chat, queue: [...chat.queue, prompt] }))
    return
  }
  if (isRunning(chat)) {
    update(chatId, (chat) => ({ ...chat, queue: [...chat.queue, prompt] }))
    if (followUp === "steer") {
      steering.add(prompt.id)
      steerNext(chatId)
    }
    return
  }
  // What a failure held back waits its turn, instead of stopping this one.
  for (const { id } of chat?.queue ?? []) steering.delete(id)
  if (chat) start(chatId, prompt)
  else startChat({ chatId, folder, prompt, workspace })
}

/** Whether a chat's agent works on what another agent handed it. */
function isHandedTask(chat: Conversation | undefined): boolean {
  return Boolean(chat?.delegation || chat?.askedFrom)
}

interface NewChat {
  chatId?: string
  /** Without one, it's named after its first message. */
  title?: string
  folder: string | undefined
  workspace?: Workspace
  /** The task it was handed, for a chat another one's agent starts. */
  delegation?: Delegation
  /** Set when that agent is on another computer. */
  askedFrom?: AskedFrom
  /** Set when the work is done on another computer. */
  away?: AwayTask
  /** Set when the same prompt went to other models too. */
  comparison?: Comparison
  prompt: Prompt
}

/** Starts a chat with its first message, and returns its id. */
export function startChat({
  chatId = crypto.randomUUID(),
  title,
  folder,
  workspace,
  delegation,
  askedFrom,
  away,
  comparison,
  prompt,
}: NewChat): string {
  const created: Conversation = {
    id: chatId,
    title: title?.trim() || toTitle(prompt),
    updatedAt: new Date(),
    folder,
    ...placeOf(folder ? workspace : undefined),
    delegation,
    askedFrom,
    away,
    comparison,
    turns: [],
    queue: [],
    requests: [],
  }
  useChatStore.setState(({ chats }) => ({
    chats: { ...chats, [chatId]: created },
  }))
  start(chatId, prompt)
  return chatId
}

const RESUME_TEXT = "Resume work from where you left off."

/** Going on never turns a message that asked for no changes into work. */
function resumeMode(chat: Conversation): Prompt["mode"] {
  const mode = chat.turns.findLast(({ prompt }) => prompt)?.prompt?.mode
  return mode === "goal" ? undefined : mode
}

/**
 * Goes on with a chat that a plan limit stopped, with the choices of its last
 * message unless there are others. A message the agent never got to work on is
 * sent again instead.
 */
export function resumeLimited(chatId: string, choice?: SessionChoice): void {
  const chat = getChat(chatId)
  const turn = chat?.turns.at(-1)
  if (!chat?.limit || turn?.status !== "failed") return
  if (turn.prompt && !turn.parts.length) {
    retry(chatId, choice)
    return
  }
  const last = chat.turns.findLast(({ prompt }) => prompt)?.prompt
  const chosen = choice ?? last
  if (!chosen) return
  const { model, effort, access } = chosen
  // What rcode told it in between is part of the same work.
  const asked = chat.turns.findLast(({ prompt }) => prompt && !prompt.watch)
  const sender = asked?.prompt?.sentBy
  sendPrompt(chatId, chat.folder, {
    model,
    effort,
    access,
    mode: resumeMode(chat),
    id: crypto.randomUUID(),
    text: RESUME_TEXT,
    attachments: [],
    // Still the same step, so its workflow reads the answer.
    sentBy: sender?.kind === "workflow" ? sender : undefined,
  })
}

/** Continues a stopped turn with the choices currently in the composer. */
export function resumeWork(chatId: string, choice: SessionChoice): void {
  const chat = getChat(chatId)
  if (chat?.turns.at(-1)?.status !== "interrupted") return

  const { model, effort, access } = choice
  sendPrompt(chatId, chat.folder, {
    model,
    effort,
    access,
    mode: resumeMode(chat),
    id: crypto.randomUUID(),
    text: RESUME_TEXT,
    attachments: [],
  })
}

/**
 * Sends a message to an open chat with the choices it already has, after what
 * its agent is doing. Returns whether there was a model to send it to.
 */
export function continueChat(chatId: string, text: string): boolean {
  const chat = getChat(chatId)
  const last = chat?.turns.findLast(({ prompt }) => prompt)?.prompt
  if (!chat || !last) return false
  const draft = useChatStore.getState().drafts[chatId]
  const { model, effort } = draft?.model ? draft : last
  if (!model) return false
  sendPrompt(
    chatId,
    chat.folder,
    {
      id: crypto.randomUUID(),
      text,
      attachments: [],
      model,
      effort: resolveEffort(model, effort),
      access: last.access,
    },
    "queue"
  )
  return true
}

function start(chatId: string, prompt: Prompt): void {
  const now = Date.now()
  clearSuggestion(chatId)
  update(chatId, (chat) => ({
    ...chat,
    // A side chat opens empty, and is named after its first message.
    title:
      chat.sideOf && !chat.turns.length && chat.title === SIDE_TITLE
        ? toTitle(prompt)
        : chat.title,
    // Writing in it brings it back to the list.
    archivedAt: undefined,
    settledAt: undefined,
    unsettledAt: undefined,
    // Only the person's own message wakes it here. A reply wakes it as it ends.
    snoozedUntil: prompt.watch || prompt.sentBy ? chat.snoozedUntil : undefined,
    limit: undefined,
    // Writing in it here goes on here.
    movedTo: undefined,
    askedAt: prompt.watch || prompt.sentBy ? chat.askedAt : new Date(now),
    // Going on with a task that was called off takes that back.
    delegation: chat.delegation && { ...chat.delegation, isCanceled: false },
    // Another agent starts with a context of its own.
    context:
      chat.turns.at(-1)?.model.agent === prompt.model.agent
        ? chat.context
        : undefined,
    updatedAt: new Date(now),
    turns: [
      ...chat.turns,
      {
        ...startTurn(prompt.model, now, prompt),
        // Side questions stay out of the project's knowledge.
        ...(chat.sideOf ? { record: { skip: true } } : {}),
      },
    ],
  }))
  dispatch(chatId, prompt)
}

/** Brings a message to its agent, and says in the chat when it can't be. */
function dispatch(chatId: string, prompt: Prompt): void {
  undelivered.add(prompt.id)
  unread.add(prompt.id)
  const chat = getChat(chatId)
  const delivered = chat?.away
    ? awayAgent().send(chat, prompt)
    : deliver(chatId, prompt)
  delivered
    .catch((error: unknown) => {
      const last = getChat(chatId)?.turns.at(-1)
      if (last?.id !== prompt.id || last.status !== "running") return
      // The next try starts from a new session.
      forgetAgent(chatId)
      const message = error instanceof Error ? error.message : String(error)
      update(chatId, (chat) => endTurn(chat, "failed", message, Date.now()))
      markUnread(chatId)
    })
    .finally(() => {
      undelivered.delete(prompt.id)
      if (!isRunning(getChat(chatId))) unread.delete(prompt.id)
    })
}

/**
 * Copies a file to its chat and notes the copy's name wherever the file is by
 * then: still in the draft, waiting to be sent, or in a message.
 */
export async function keepFile(attachment: ChatAttachment): Promise<string> {
  const { id, chatId, saved } = attachment
  const name = await copyAttachment(attachment)
  if (saved) return name
  const note = <T extends { attachments: ChatAttachment[] }>(owner: T): T =>
    owner.attachments.some((file) => file.id === id && !file.saved)
      ? {
          ...owner,
          attachments: owner.attachments.map((file) =>
            file.id === id ? { ...file, saved: name } : file
          ),
        }
      : owner
  useChatStore.setState(({ drafts }) => {
    const draft = drafts[chatId]
    return draft ? { drafts: { ...drafts, [chatId]: note(draft) } } : {}
  })
  update(chatId, (chat) => ({
    ...chat,
    queue: chat.queue.map(note),
    turns: chat.turns.map((turn) => {
      const prompt = turn.prompt && note(turn.prompt)
      return prompt === turn.prompt ? turn : { ...turn, prompt }
    }),
  }))
  return name
}

/** Makes the worktree a chat waits for. Asking again waits for the same one. */
function ensureWorktree(chatId: string): Promise<void> | undefined {
  const known = making.get(chatId)
  if (known) return known
  const chat = getChat(chatId)
  if (!chat?.folder || !chat.newWorktree) return undefined
  const { folder, newWorktree, title } = chat
  update(chatId, (chat) => ({ ...chat, preparing: "Creating worktree" }))
  const made = makeWorktree(folder, newWorktree, title)
    .then(async (worktree) => {
      // Kept before it's set up, so a restart finds it.
      update(chatId, (chat) => ({
        ...chat,
        newWorktree: undefined,
        worktree: worktree?.folder,
        branch: worktree?.branch ?? chat.branch,
      }))
      if (worktree) await setUp(chatId, folder, worktree.folder)
    })
    .finally(() => {
      making.delete(chatId)
      update(chatId, (chat) => ({ ...chat, preparing: undefined }))
    })
  making.set(chatId, made)
  return made
}

/** Runs what the project sets a worktree up with, and notes what failed. */
async function setUp(
  chatId: string,
  folder: string,
  worktree: string
): Promise<void> {
  update(chatId, (chat) => ({ ...chat, preparing: "Setting up worktree" }))
  const note = await setUpWorktree(folder, worktree)
  if (note) setupNotes.set(chatId, note)
  update(chatId, (chat) => ({ ...chat, preparing: undefined }))
}

async function deliver(chatId: string, prompt: Prompt): Promise<void> {
  const replaces = retried.get(prompt.id)
  retried.delete(prompt.id)
  const place = ensureWorktree(chatId)
  if (place) {
    await place
    // It was stopped on the way.
    if (!undelivered.has(prompt.id)) return
  }
  const chat = getChat(chatId)
  if (!chat) return
  const connection = connect(chatId, chat, prompt)
  const informed = connection.informed
  const previous = chat.turns.slice(0, -1)
  // A CLI can acknowledge a turn and still drop its prompt when interrupted.
  const earlier = informed
    ? previous.slice(
        previous.findLastIndex(({ status }) => status !== "interrupted") + 1
      )
    : [...sideContext(chat, useChatStore.getState().chats), ...previous]
  const outgoing = toOutgoing(prompt)
  const { text, attachments } = withHandoff(
    outgoing.text,
    earlier,
    workFolder(chat)
  )
  const project = chat.folder
    ? (findProject(useProjectStore.getState().projects, chat.folder) ??
      folderProject(chat.folder))
    : undefined
  const [names, description, context, branches] = await Promise.all([
    Promise.all(
      [
        // An earlier file that was never copied is gone after a restart.
        ...(await Promise.all(
          attachments
            .filter(({ file, saved }) => file || saved)
            // A side chat's agent reads its own copies of its chat's files.
            .map((file) =>
              file.chatId === chatId ? file : copyFile(file, chatId)
            )
        )),
        ...prompt.attachments,
      ].map(keepFile)
    ),
    // Without it the message still goes out.
    project && !connection.knowsProject
      ? findDescription(project).catch(() => undefined)
      : undefined,
    chat.folder
      ? callDesktop(
          "context_for_folder",
          { folder: chat.folder },
          z.string().nullable()
        ).catch(() => undefined)
      : undefined,
    chat.folder
      ? fetchBranches(workFolder(chat) ?? chat.folder).catch(() => null)
      : null,
    // The files as they are before the agent reads the message. Its worktree
    // can be on its way back until then.
    connection.opened.then(() =>
      chat.worktree && !prompt.watch && !prompt.sentBy
        ? saveCheckpoint(chatId, chat.worktree, prompt.id, replaces)
        : undefined
    ),
  ])
  // It was stopped on the way.
  if (!undelivered.delete(prompt.id)) return
  connection.informed = true
  const notes: string[] = []
  if (connection.otherFolders.length && !connection.knowsProject) {
    // Not every CLI tells its model about them.
    notes.push(
      `[This project has more folders than your working directory, and you can work in them too: ${connection.otherFolders.join(", ")}]`
    )
  }
  // A new agent reads it in the handoff.
  if (connection.hasUndone && informed) {
    notes.push(
      "[I undid file changes you made earlier in this chat. Read the files again before relying on them.]"
    )
  }
  // An agent that goes on with its own conversation was told already, unless
  // that conversation started outside of rcode.
  const isNew =
    !informed || (!!chat.importedFrom && !connection.watchInstructions)
  if (isNew)
    notes.push(
      isHandedTask(chat) ? `${videoNote}\n\n${watchNote}` : newAgentNote
    )
  if (!informed && isHandedTask(chat)) notes.push(delegateNote)
  if (!informed && chat.sideOf) notes.push(sideNote)
  const moved = !informed ? moveNote(chat) : undefined
  if (moved) notes.push(moved)
  if (!informed && chat.movedFrom) {
    const { folder } = chat.movedFrom
    notes.push(
      `[This chat was moved here from another computer, and you have its work.${folder ? ` It worked in ${JSON.stringify(folder)} there, so read paths under it as paths in your working directory.` : ""} Dependencies, processes and files git ignores didn't come along.]`
    )
  }
  if (!isNew && !connection.watchInstructions) notes.push(watchNote)
  if (chat.worktree && isNew) {
    notes.push(
      `[You're working in a git worktree, not in the project's main checkout at ${JSON.stringify(chat.folder)}. Make your changes here, and leave that checkout alone. Stay on the branch that is checked out here unless I ask for another one, and then make it in this worktree.]`
    )
  }
  // It may have started while the message was written, on the branch before.
  if (place && chat.branch && !informed) {
    notes.push(
      `[The branch ${JSON.stringify(chat.branch)} was just made for this chat and is checked out. Do your work on it.]`
    )
  }
  const lastBranch = connection.branch ?? chat.branch
  if (
    informed &&
    lastBranch &&
    branches?.current &&
    lastBranch !== branches.current
  ) {
    notes.push(
      `[This folder is now on the branch ${JSON.stringify(branches.current)}. Files can differ from what you read before.]`
    )
  }
  // What was checked out while it was a draft isn't its work.
  if (branches?.current && !previous.length) {
    const { current } = branches
    update(chatId, (chat) => ({ ...chat, branch: current }))
  }
  if (branches) noteBranch(chatId, branches)
  const setupNote = setupNotes.get(chatId)
  if (setupNote) notes.push(setupNote)
  if (description && !connection.knowsProject) {
    notes.push(
      `[This project is described in ${description}. Read it for context before you start.]`
    )
  }
  if (chat.folder && isNew) {
    notes.push(
      "[Before exploring project history, read .knowledge/INDEX.md if it exists, then open only the relevant change records.]"
    )
  }
  if (context && context !== connection.contextMap) {
    notes.push(
      `[The local context map is at ${JSON.stringify(context)}. Use it to find relevant prior work records across the project.]`
    )
  }
  notes.push(...outgoing.notes)
  connection.knowsProject = true
  connection.hasUndone = false
  rememberAgent(chatId, connection)
  await sendTurn(
    chatId,
    prompt.id,
    [...notes, text].filter(Boolean).join("\n\n"),
    names,
    toSettings(prompt),
    !prompt.watch && !prompt.sentBy,
    outgoing
  )
  setupNotes.delete(chatId)
  if (connections.get(chatId) === connection) {
    if (context) connection.contextMap = context
    connection.watchInstructions = true
    rememberAgent(chatId, connection)
  }
}

/** Tells a new agent how a video it made shows in the chat. */
export const videoNote =
  "[To show me a video, put it in your reply as a Markdown image with its absolute path, such as ![Demo](/path/to/demo.mp4). It plays in the chat.]"

/** Tells a new agent how to wait for something without polling. */
export const watchNote = `[To wait for something, don't poll or sleep: end your reply with a fenced code block in the language rcode-watch holding one JSON object, and I wake you with a message when it changes. Kinds:
- {"kind":"pullRequest","pr":17}: its checks finish, a review, a new or edited comment (inline ones too, from people or review bots), merged or closed. It keeps going until it's merged or closed. Works on GitHub, GitLab merge requests, Bitbucket Cloud and Data Center, Origin, Azure DevOps, Forgejo and Gitea; use the number or the link.
- {"kind":"checks","ref":"main"}: the CI checks of a branch, tag or commit finish.
- {"kind":"command","command":"…","until":"success","every":30}: a read-only command until it passes ("success"), fails ("failure") or its output changes ("change"); every is in seconds.
- {"kind":"file","path":"/absolute/path.log","text":"ready"}: the text appears in the file, or without text, any change.
- {"kind":"process","pid":1234}: the process exits.
- {"kind":"url","url":"http://localhost:3000","status":200}: it answers, with any 2xx or 3xx without status.
- {"kind":"timer","after":20}: minutes from now.
I tell the host from the link or the folder's remote; add "host" ("github", "gitlab", "bitbucket", "origin", "azure", "forgejo" or "bitbucketDataCenter") only for a self-hosted one I can't tell. Add "label" for a few words I see, and "timeout" for the most minutes to wait (up to 1440). Several blocks start several watches.]`

/** Tells an agent that another one waits for what it answers. */
export const delegateNote =
  "[Another agent handed you this task, in a chat of your own. Do the work yourself, and nothing outside the task. Your last message goes back to that agent, which sees nothing else of this chat, so make it complete: what you found or changed, in which files, the checks you ran, and what you couldn't verify.]"

/** What a new agent is told before its first message. */
export const newAgentNote = `${videoNote}

[When a chart, diagram, or interactive demo would make the answer clearer, prefer publishing it inline with html_preview and html_render.]

${watchNote}`

/** Sends the next held message, unless the last one went wrong. */
export function sendNext(chatId: string): void {
  const chat = getChat(chatId)
  if (!chat || isRunning(chat) || chat.turns.at(-1)?.status === "failed") return
  const next = chat.queue[0]
  if (next && !editing.has(next.id)) sendQueued(chatId, next.id)
}

export function sendQueued(chatId: string, promptId: string): void {
  const chat = getChat(chatId)
  const prompt = chat?.queue.find(({ id }) => id === promptId)
  if (!prompt || isRunning(chat) || held.has(chatId)) return
  steering.delete(promptId)
  update(chatId, (chat) => ({
    ...chat,
    queue: chat.queue.filter(({ id }) => id !== promptId),
  }))
  start(chatId, prompt)
}

/** Holds a follow-up while it's edited, so it isn't sent half changed. */
export function editQueued(promptId: string): void {
  editing.add(promptId)
}

/**
 * Ends the edit of a follow-up, with its new text unless it was canceled, and
 * sends it if its turn came meanwhile.
 */
export function finishQueued(
  chatId: string,
  promptId: string,
  text?: string
): void {
  editing.delete(promptId)
  if (text !== undefined) {
    update(chatId, (chat) => ({
      ...chat,
      queue: chat.queue.map((prompt) =>
        prompt.id === promptId ? { ...prompt, text } : prompt
      ),
    }))
  }
  if (steering.has(promptId)) steerNext(chatId)
  sendNext(chatId)
}

export function removeQueued(chatId: string, promptId: string): void {
  steering.delete(promptId)
  editing.delete(promptId)
  update(chatId, (chat) => {
    const removed = chat.queue.find(({ id }) => id === promptId)
    removed?.attachments.forEach(discardAttachment)
    return { ...chat, queue: chat.queue.filter((item) => item !== removed) }
  })
}

/** Sends the last message again, in place of the try that failed. */
export function retry(chatId: string, choice?: SessionChoice): void {
  const chat = getChat(chatId)
  const last = chat?.turns.at(-1)
  if (!last?.prompt || last.status === "running" || chat?.away) return
  if (held.has(chatId)) return
  for (const { id } of chat?.queue ?? []) steering.delete(id)
  const prompt = { ...last.prompt, ...choice, id: crypto.randomUUID() }
  retried.set(prompt.id, last.id)
  update(chatId, (chat) => ({ ...chat, turns: chat.turns.slice(0, -1) }))
  start(chatId, prompt)
}

/** Stops the agent. What it did so far stays. */
export function stop(chatId: string): void {
  const turn = getChat(chatId)?.turns.at(-1)
  if (turn?.status !== "running") return
  if (undelivered.delete(turn.id)) {
    unread.delete(turn.id)
    update(chatId, (chat) =>
      endTurn(chat, "interrupted", undefined, Date.now())
    )
    sendNext(chatId)
    return
  }
  const chat = getChat(chatId)
  const stopped = chat?.away ? awayAgent().stop(chat) : interruptTurn(chatId)
  stopped.catch(() => {
    if (getChat(chatId)?.turns.at(-1)?.id !== turn.id) return
    unread.delete(turn.id)
    steered.delete(chatId)
    forgetAgent(chatId)
    update(chatId, (chat) =>
      endTurn(chat, "interrupted", undefined, Date.now())
    )
    sendNext(chatId)
  })
}

/**
 * Closes a chat's agent at once, in the middle of a reply too. Unlike `stop`,
 * nothing that waits is sent after it. `endsCommands` also ends what the agent
 * still runs, which some CLIs leave behind.
 */
export function endSession(chatId: string, endsCommands = false): void {
  const last = getChat(chatId)?.turns.at(-1)
  if (last) {
    undelivered.delete(last.id)
    unread.delete(last.id)
  }
  steered.delete(chatId)
  pending.delete(chatId)
  clearSessionCommands(chatId)
  const chat = getChat(chatId)
  if (chat?.away && isRunning(chat)) {
    // One that can't be reached goes on, and nobody here follows it anymore.
    awayAgent()
      .stop(chat)
      .catch(() => undefined)
  }
  const connection = connections.get(chatId)
  if (connection) {
    connections.delete(chatId)
    const close = () =>
      closeSession(chatId, endsCommands).catch(() => undefined)
    void close()
    // One that was still starting would stay behind.
    if (!connection.isOpen) {
      connection.opened.then(
        () => {
          if (!connections.has(chatId)) void close()
        },
        () => undefined
      )
    }
  }
  const now = Date.now()
  update(chatId, (chat) => ({
    ...loseAgent(endTurn(chat, "interrupted", undefined, now), now),
    requests: [],
  }))
}

/**
 * Sends a waiting follow-up before the others. The agent stops first, and one
 * that takes over learns what it had done until then.
 */
export function steer(chatId: string, promptId: string): void {
  if (!isRunning(getChat(chatId))) {
    sendQueued(chatId, promptId)
    return
  }
  update(chatId, (chat) => ({
    ...chat,
    queue: chat.queue.toSorted(
      (a, b) => Number(b.id === promptId) - Number(a.id === promptId)
    ),
  }))
  steering.add(promptId)
  steerNext(chatId)
}

/**
 * Stops the agent for the first message that steers it. An agent that hasn't
 * started on the last message would never see it, so that one goes first.
 */
function steerNext(chatId: string): void {
  const chat = getChat(chatId)
  const turn = chat?.turns.at(-1)
  if (turn?.status !== "running" || unread.has(turn.id)) return
  if (steered.get(chatId) === turn.id) return
  const next = chat?.queue.find(
    ({ id }) => steering.has(id) && !editing.has(id)
  )
  if (!next) return
  steered.set(chatId, turn.id)
  update(chatId, (chat) => ({
    ...chat,
    queue: [next, ...chat.queue.filter(({ id }) => id !== next.id)],
  }))
  stop(chatId)
}

/** Puts the files a reply changed back, and tells the agent next time. */
export async function undoTurn(chatId: string, turnId: string): Promise<void> {
  const chat = getChat(chatId)
  const turn = chat?.turns.find(({ id }) => id === turnId)
  if (!chat || !turn || turn.isUndone || isRunning(chat) || chat.away) return
  if (isBeforeMove(chat, turn)) {
    throw new Error(
      "This reply worked in the project the chat left, so it can’t be undone here."
    )
  }
  const { projects } = useProjectStore.getState()
  const others = otherFolders(projects, chat.folder)
  await undoChanges(
    folderChatOf(chat),
    workFolder(chat),
    others,
    listEdits(turn)
  )
  const connection = connections.get(chatId)
  if (connection) connection.hasUndone = true
  update(chatId, (chat) => ({
    ...chat,
    thread: chat.thread && { ...chat.thread, hasUndone: true },
    turns: chat.turns.map((item) =>
      item.id === turnId ? { ...item, isUndone: true } : item
    ),
  }))
}

/**
 * Goes back to before a message, dropping it and everything after it. The files
 * in `kept` stay, for whoever takes them.
 */
export function restore(
  chatId: string,
  turnId: string,
  kept?: readonly ChatAttachment[]
): void {
  const chat = getChat(chatId)
  const index = chat?.turns.findIndex(({ id }) => id === turnId) ?? -1
  if (index < 0 || isRunning(chat) || chat?.away) return
  dropTurns(chatId, index, kept)
}

/**
 * Closes a chat's agent and keeps it from starting while `work` changes its
 * files. What is sent meanwhile waits, and goes out after.
 */
export async function holdAgent(
  chatId: string,
  work: () => Promise<void>
): Promise<void> {
  // What a failure held back goes on waiting for the person.
  const wasWaiting = Boolean(getChat(chatId)?.queue.length)
  held.add(chatId)
  endSession(chatId)
  try {
    await work()
  } finally {
    held.delete(chatId)
    if (!wasWaiting) sendNext(chatId)
  }
}

/**
 * Sends a message again with another text, in place of it and everything after
 * it. Changed files stay as they are.
 */
export function resendEdited(
  chatId: string,
  turnId: string,
  text: string,
  choice: SessionChoice
): void {
  const chat = getChat(chatId)
  const index = chat?.turns.findIndex(({ id }) => id === turnId) ?? -1
  const prompt = chat?.turns[index]?.prompt
  if (!chat || !prompt || isRunning(chat) || chat.away) return
  if (held.has(chatId)) return
  dropTurns(chatId, index, prompt.attachments)
  sendPrompt(chatId, chat.folder, {
    ...prompt,
    ...choice,
    id: crypto.randomUUID(),
    text,
    mentions: keptMentions(text, prompt.mentions),
  })
}

/**
 * Drops the turns from one on, with their files except the ones in `kept`, and
 * what they watch for, which would wake an agent that never asked for it.
 */
function dropTurns(
  chatId: string,
  index: number,
  kept: readonly ChatAttachment[] = []
): void {
  // The agent still remembers what was dropped, so a new one takes its place.
  const connection = connections.get(chatId)
  if (connection) connections.set(chatId, { ...connection, isStale: true })
  const chat = getChat(chatId)
  if (chat) {
    const ids = chat.turns.slice(index).map(({ id }) => id)
    dropCheckpoints(chat, ids)
  }
  update(chatId, (chat) => {
    const dropped = chat.turns.slice(index)
    const isDropped = (watch: Watch) =>
      dropped.some(({ id }) => id === watch.turnId)
    const ended = new Set(
      chat.watches?.filter(isDropped).map(({ id }) => id) ?? []
    )
    for (const { prompt } of dropped) {
      for (const file of prompt?.attachments ?? []) {
        if (!kept.includes(file)) discardAttachment(file)
      }
    }
    return {
      ...chat,
      turns: chat.turns.slice(0, index),
      watches: chat.watches?.filter(({ id }) => !ended.has(id)),
      queue: chat.queue.filter(({ watch }) => !watch || !ended.has(watch.id)),
      requests: chat.requests.filter(
        (request) =>
          request.type !== "secret" ||
          !dropped.some(({ id }) => id === request.turnId)
      ),
      context: undefined,
      limit: undefined,
      thread: undefined,
      updatedAt: new Date(),
    }
  })
}

export function answer(
  chatId: string,
  requestId: string,
  reply: SessionAnswer
): void {
  update(chatId, (chat) => ({
    ...chat,
    requests: chat.requests.filter(({ id }) => id !== requestId),
  }))
  const chat = getChat(chatId)
  if (chat?.away) {
    // It's asked again with the next look, when this didn't get there.
    awayAgent()
      .answer(chat, requestId, reply)
      .catch((error: unknown) => showError(error, "Couldn’t send your answer"))
    return
  }
  answerRequest(chatId, requestId, reply).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    forgetAgent(chatId)
    update(chatId, (chat) => endTurn(chat, "failed", message, Date.now()))
  })
}

/**
 * Shows what the computer that works on a chat says of it. A reply that ended
 * there ends here too, and what waited goes out.
 */
export function showAway(
  chatId: string,
  news: Partial<
    Pick<Conversation, "turns" | "requests" | "away" | "branch" | "preparing">
  >
): void {
  const wasRunning = isRunning(getChat(chatId))
  update(chatId, (chat) => ({
    ...chat,
    ...news,
    updatedAt: news.turns ? new Date() : chat.updatedAt,
  }))
  const last = getChat(chatId)?.turns.at(-1)
  if (!last || !news.turns) return
  undelivered.delete(last.id)
  unread.delete(last.id)
  if (last.status === "running") {
    steerNext(chatId)
    return
  }
  if (!wasRunning) return
  steered.delete(chatId)
  if (last.status !== "interrupted") markUnread(chatId)
  sendNext(chatId)
}

/** Ends a reply on another computer that nobody can follow anymore. */
export function endAway(chatId: string, error: string): void {
  update(chatId, (chat) =>
    loseAgent(endTurn(chat, "failed", error, Date.now()), Date.now())
  )
  markUnread(chatId)
}

/**
 * Takes a chat that another computer had. One whose agent was at work goes on
 * right away, and then what waits in it, once a new worktree is set up.
 */
export function receiveChat(
  chat: Conversation,
  { goesOn, isNewWorktree }: { goesOn: boolean; isNewWorktree: boolean }
): void {
  const { id, folder, worktree } = chat
  useChatStore.setState(({ chats }) => ({ chats: { ...chats, [id]: chat } }))
  // Its agent waits for this, and the computer it comes from doesn't.
  if (isNewWorktree && folder && worktree) {
    making.set(
      id,
      setUp(id, folder, worktree).finally(() => making.delete(id))
    )
  }
  const last = chat.turns.findLast(({ prompt }) => prompt)?.prompt
  if (goesOn && last) resumeWork(id, last)
  else sendNext(id)
}

/** Names a chat after the first line of its first message. */
export function toTitle({
  text,
  attachments,
  lineComments,
}: Pick<Prompt, "text" | "attachments" | "lineComments">): string {
  const said = [text, ...(lineComments ?? []).map((comment) => comment.text)]
  const line = said
    .flatMap((part) => part.split("\n"))
    .find((part) => part.trim())
  return (
    line?.trim().slice(0, 80) ||
    attachments[0]?.name ||
    lineComments?.[0]?.path ||
    "New chat"
  )
}
