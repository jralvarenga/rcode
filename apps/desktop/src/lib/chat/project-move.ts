import { delegatesOf, isOver, taskStatus } from "@/lib/chat/delegates"
import { openChat } from "@/lib/chat/history"
import { isPartOfAnother } from "@/lib/chat/list"
import { isRunning, relocateChat, useChatStore } from "@/lib/chat/store"
import { runningSubagents } from "@/lib/chat/subagents"
import { stopWatch } from "@/lib/chat/watches/runner"
import { activeWatches } from "@/lib/chat/watches/state"
import { saveSchedule, useScheduleStore } from "@/lib/orchestration/schedules"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { sideChatsOf } from "@/lib/side-chats/context"
import type { Conversation } from "@/models/chat"
import type { Watch } from "@/models/watch"

/**
 * Why a chat can't move to another project now, or `undefined` when it can.
 * As in T3 Code, its work has to be over first, and only chats of their own
 * move: a task or a side chat goes where its chat is.
 */
export function moveBlocker(chat: Conversation): string | undefined {
  if (chat.archivedAt) return "Restore the chat before moving it."
  if (isPartOfAnother(chat)) return "It moves with the chat it’s part of."
  if (chat.away || chat.askedFrom) {
    return "Its agent works on another computer."
  }
  if (chat.movedTo) return `It goes on on ${chat.movedTo.name}.`
  if (isAtWork(chat)) {
    return "Finish or stop the chat’s current work before moving it."
  }
  const state = useChatStore.getState()
  // They move with it. One that wasn't opened has nobody working in it.
  const sides = sideChatsOf(state, chat.id)
  if (sides.some((side) => "turns" in side && isAtWork(side))) {
    return "Its side chats are still working. Stop them first."
  }
  const tasks = [chat, ...sides].flatMap(({ id }) => delegatesOf(state, id))
  if (tasks.some((task) => !isOver(taskStatus(task)))) {
    return "Its tasks for other agents are still working. Stop them first."
  }
  return undefined
}

/** Whether something in a chat still needs the folder it's in. */
function isAtWork(chat: Conversation): boolean {
  return (
    isRunning(chat) ||
    chat.preparing !== undefined ||
    chat.requests.length > 0 ||
    runningSubagents(chat).length > 0
  )
}

/**
 * Whether a watch reads the chat's folder, which means another one after a
 * move: its checks and commands, and a pull request named by its number.
 */
export function readsFolder({ spec }: Pick<Watch, "spec">): boolean {
  if (!spec) return false
  switch (spec.kind) {
    case "checks":
    case "command":
      return true
    case "pullRequest":
      return !String(spec.pr).includes("/")
    default:
      return false
  }
}

/**
 * Moves a chat to a project, in its main checkout, or to no project with
 * `folder` missing (FR-PR-1, after T3 Code's `thread.workspace.move`). Files
 * never move: what the chat did stays in the folder and worktree it leaves,
 * where its earlier replies can't be undone from here anymore. Its linked pull
 * requests, issues, group and terminals stay with it. Its side chats and
 * scheduled tasks follow it, and the watches that read the folder end. The
 * tasks it handed out are over, and stay where their work is.
 */
export async function moveToProject(
  chatId: string,
  folder: string | undefined
): Promise<void> {
  await openChat(chatId)
  const sides = sideChatsOf(useChatStore.getState(), chatId).map(({ id }) => id)
  await Promise.all(sides.map((id) => openChat(id)))
  const chat = useChatStore.getState().chats[chatId]
  if (!chat) throw new Error("This chat doesn’t exist anymore.")
  const blocker = moveBlocker(chat)
  if (blocker) throw new Error(blocker)
  const { projects } = useProjectStore.getState()
  const target = folder ? findProject(projects, folder) : undefined
  if (folder && target?.folders[0] !== folder) {
    throw new Error("That project doesn’t exist anymore.")
  }
  const current = chat.folder ? findProject(projects, chat.folder) : undefined
  const isSame = target
    ? current?.id === target.id
    : !folder && chat.folder === undefined
  if (isSame) return
  const moving = [chatId, ...sides]
  for (const id of moving) {
    const conversation = useChatStore.getState().chats[id]
    if (!conversation) continue
    for (const watch of activeWatches(conversation)) {
      if (readsFolder(watch)) stopWatch(id, watch.id)
    }
    relocateChat(id, folder)
  }
  const scheduled = useScheduleStore
    .getState()
    .tasks.filter(
      (task) =>
        task.chatId && moving.includes(task.chatId) && task.folder !== folder
    )
  // The chat moved already, and each run goes where the chat is.
  await Promise.all(scheduled.map((task) => saveSchedule({ ...task, folder })))
}
