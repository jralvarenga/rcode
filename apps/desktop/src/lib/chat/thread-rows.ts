import { isBeforeMove, movesAfter } from "@/lib/chat/moves"
import { isAsked } from "@/lib/chat/rewind"
import type {
  BranchOrigin,
  ChatTurn,
  Conversation,
  ProjectMove,
} from "@/models/chat"

/** What the conversation shows of one message and its reply. */
export type TurnRow = {
  turn: ChatTurn
  /** Whether another model took over with it, which a checkpoint marks. */
  switchesModel: boolean
  isLast: boolean
  /** One of the last two, whose moving parts can't be cut off at the edges. */
  isNearEnd: boolean
  /** Names the model, for the first reply. */
  showsModel: boolean
  /** Whether its agent waits for an answer. Only the last can. */
  isBlocked: boolean
  /** What is being done before its agent can start. Only the last has it. */
  preparing: string | undefined
  /** Whether a plan limit ended it, and the chat still waits for it. */
  isLimited: boolean
  /** Its agent and files are on another computer, so it can't change. */
  isFixed: boolean
  /** Whether it can be gone back to before. */
  canRewind: boolean
  /** Whether its file changes can be undone from here. */
  canUndo: boolean
  /** The moves to other projects right after it. */
  moves: ProjectMove[]
  /** Where the chat was branched off, when it was right after this one. */
  branchedFrom: BranchOrigin | undefined
}

const NO_MOVES: ProjectMove[] = []

/**
 * Describes each message of a conversation. A finished message keeps the same
 * values while a later one streams, starts or ends, so its row doesn't render
 * again, apart from the one that stops being last.
 */
export function describeTurns(chat: Conversation): TurnRow[] {
  const { turns } = chat
  const last = turns.at(-1)
  const isFixed = Boolean(chat.away || chat.movedTo)
  const firstAsked = turns.findIndex(({ prompt }) => isAsked(prompt))
  return turns.map((turn, index) => {
    const isLast = turn === last
    const before = turns[index - 1]
    const moves = chat.projectMoves?.length ? movesAfter(chat, index) : []
    return {
      turn,
      switchesModel: Boolean(
        turn.prompt && before && before.model.id !== turn.model.id
      ),
      isLast,
      isNearEnd: index >= turns.length - 2,
      showsModel: index === 0,
      isBlocked: isLast && chat.requests.length > 0,
      preparing: isLast ? chat.preparing : undefined,
      isLimited: isLast && chat.limit !== undefined,
      isFixed,
      canRewind: !isFixed && firstAsked >= 0 && index >= firstAsked,
      canUndo: !isFixed && !isBeforeMove(chat, turn),
      moves: moves.length ? moves : NO_MOVES,
      branchedFrom:
        chat.branchedFrom?.turnId === turn.id ? chat.branchedFrom : undefined,
    }
  })
}

/** Whether two rows show the same, their moves compared one by one. */
export function isSameTurnRow(a: TurnRow, b: TurnRow): boolean {
  const keys = Object.keys(a) as (keyof TurnRow)[]
  return keys.every((key) =>
    key === "moves"
      ? a.moves.length === b.moves.length &&
        a.moves.every((move, index) => move === b.moves[index])
      : Object.is(a[key], b[key])
  )
}
