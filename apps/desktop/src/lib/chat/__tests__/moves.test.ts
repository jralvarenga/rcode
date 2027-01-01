import { expect, test } from "bun:test"

import { isBeforeMove, moveNote, movesAfter } from "@/lib/chat/moves"
import type { ChatTurn } from "@/models/chat"

const turn = (startedAt: number) => ({ startedAt }) as ChatTurn

test("only replies from before the last move are before it", () => {
  const chat = { projectMoves: [{ at: 10 }, { at: 20, from: "/work/app" }] }
  expect(isBeforeMove(chat, turn(15))).toBe(true)
  expect(isBeforeMove(chat, turn(25))).toBe(false)
  expect(isBeforeMove({}, turn(1))).toBe(false)
})

test("the note names the folder the chat left, its worktree first", () => {
  expect(moveNote({})).toBeUndefined()
  const note = moveNote({
    projectMoves: [
      {
        at: 1,
        from: "/work/app",
        fromWorktree: "/wt/app/fix",
        to: "/work/api",
      },
    ],
  })
  expect(note).toContain("moved to another project")
  expect(note).toContain('"/wt/app/fix"')
  expect(moveNote({ projectMoves: [{ at: 1, from: "/work/app" }] })).toContain(
    "out of its project"
  )
})

test("a move shows under the last message before it", () => {
  const chat = {
    projectMoves: [{ at: 15 }, { at: 40 }],
    turns: [turn(10), turn(20), turn(30)],
  }
  expect(movesAfter(chat, 0)).toEqual([{ at: 15 }])
  expect(movesAfter(chat, 1)).toEqual([])
  expect(movesAfter(chat, 2)).toEqual([{ at: 40 }])
  expect(movesAfter(chat, 3)).toEqual([])
})
