import type {
  ChatModel,
  ComparedChat,
  Comparison,
  ListedChat,
  ModelChoice,
  Workspace,
} from "@/models/chat"

/** The fewest models a prompt goes to at once, and the most. */
export const MIN_MODELS = 2
export const MAX_MODELS = 4

/** How one of the compared chats stands, as its row says. */
export type ComparedState =
  "working" | "waiting" | "done" | "failed" | "stopped"

/** One compared chat, as the row above each of them shows it. */
export type ComparedRow = ComparedChat &
  Pick<ListedChat, "activity" | "status" | "limit"> & {
    state: ComparedState
    isArchived: boolean
  }

/** The models chosen to send to at once, and how to change them. */
export type SeveralModels = {
  /** Missing while one model is chosen. */
  models: ModelChoice[] | undefined
  onChange: (models: ModelChoice[] | undefined) => void
}

/** What the row needs to know about a chat, open or only listed. */
type Known = Pick<
  ListedChat,
  "activity" | "status" | "limit" | "archivedAt"
> & {
  /** The model of its last message, when it's open. */
  model?: Pick<ChatModel, "agent" | "name">
}

/**
 * Adds a model to the ones chosen, or takes it out when it's there. One is
 * always left, and no more than the most are added.
 */
export function toggleModel(
  chosen: readonly ModelChoice[],
  model: ChatModel,
  effort?: string
): ModelChoice[] {
  if (chosen.some((choice) => choice.model.id === model.id)) {
    return chosen.length > 1
      ? chosen.filter((choice) => choice.model.id !== model.id)
      : [...chosen]
  }
  if (chosen.length >= MAX_MODELS) return [...chosen]
  return [...chosen, { model, effort }]
}

/** Changes the effort of one of the models chosen. */
export function changeEffort(
  chosen: readonly ModelChoice[],
  modelId: string,
  effort: string
): ModelChoice[] {
  return chosen.map((choice) =>
    choice.model.id === modelId ? { ...choice, effort } : choice
  )
}

/** The models a prompt goes to, when there are enough to compare. */
export function comparedModels(
  chosen: readonly ModelChoice[] | undefined
): ModelChoice[] | undefined {
  return chosen && chosen.length >= MIN_MODELS ? [...chosen] : undefined
}

/**
 * Where each compared chat works: a new worktree of its own, whatever
 * Settings says, so none overwrites another. A base chosen for a new worktree
 * is kept, but not its branch's name, which only one of them could have.
 */
export function comparedWorkspace(chosen: Workspace | undefined): Workspace {
  if (chosen?.kind === "new") {
    return { kind: "new", base: chosen.base, isLocal: chosen.isLocal }
  }
  return { kind: "new" }
}

/** Says how a chat stands, from what the list knows about it. */
export function comparedState({
  activity,
  status,
}: Pick<Known, "activity" | "status">): ComparedState {
  if (activity === "waiting") return "waiting"
  if (activity === "running") return "working"
  if (status === "failed") return "failed"
  if (status === "interrupted") return "stopped"
  // A chat that has just started has no status yet.
  return status === "completed" ? "done" : "working"
}

/**
 * Lists the chats a prompt went to, in the order they were sent. Deleted ones
 * are left out, and one that changed its model shows the one it has now.
 */
export function listCompared(
  comparison: Comparison,
  find: (chatId: string) => Known | undefined
): ComparedRow[] {
  return comparison.chats.flatMap((compared) => {
    const known = find(compared.chatId)
    if (!known) return []
    return [
      {
        ...compared,
        agent: known.model?.agent ?? compared.agent,
        model: known.model?.name ?? compared.model,
        activity: known.activity,
        status: known.status,
        limit: known.limit,
        state: comparedState(known),
        isArchived: Boolean(known.archivedAt),
      },
    ]
  })
}
