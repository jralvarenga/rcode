import type { ChatTurn, Conversation, ProjectMove } from "@/models/chat"

/**
 * Whether a message was worked on before the chat last moved to another
 * project. Its edits are in the folder it left, where undoing them from here
 * would change the wrong files.
 */
export function isBeforeMove(
  chat: Pick<Conversation, "projectMoves">,
  turn: Pick<ChatTurn, "startedAt">
): boolean {
  const last = chat.projectMoves?.at(-1)
  return last !== undefined && turn.startedAt < last.at
}

/**
 * The project folder and worktree a message was worked on in, which aren't the
 * chat's own anymore when it moved since.
 */
export function placeAt(
  chat: Pick<Conversation, "folder" | "worktree" | "projectMoves">,
  turn: Pick<ChatTurn, "startedAt">
): Pick<Conversation, "folder" | "worktree"> {
  const left = chat.projectMoves?.find(({ at }) => turn.startedAt < at)
  if (!left) return { folder: chat.folder, worktree: chat.worktree }
  return { folder: left.from, worktree: left.fromWorktree }
}

/** What a new agent is told about the chat's last move, if it moved. */
export function moveNote(
  chat: Pick<Conversation, "projectMoves">
): string | undefined {
  const last = chat.projectMoves?.at(-1)
  if (!last) return undefined
  const from = last.fromWorktree ?? last.from
  const left = from
    ? `The messages before it worked in ${JSON.stringify(from)}, and their files are still there.`
    : "The messages before it worked in a folder of their own, and their files are still there."
  return `[This chat was moved ${last.to ? "to another project" : "out of its project"}. ${left} Work in your working directory now, and read the files there before relying on what was said about them.]`
}

/**
 * The moves that came after a message and before the next one, which the
 * conversation marks under it.
 */
export function movesAfter(
  { projectMoves = [], turns }: Pick<Conversation, "projectMoves" | "turns">,
  index: number
): ProjectMove[] {
  const turn = turns[index]
  if (!turn) return []
  const next = turns[index + 1]?.startedAt ?? Number.POSITIVE_INFINITY
  return projectMoves.filter(({ at }) => at > turn.startedAt && at <= next)
}
