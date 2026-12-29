import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import type { ChatSummary } from "@/models/chat"

const checkpointStateSchema = z.enum([
  "ready",
  "missing",
  "mainCheckout",
  "shared",
])

/** Whether a worktree's files can go back to before a message, or why not. */
export type CheckpointState = z.infer<typeof checkpointStateSchema>

/**
 * Copies a worktree's files right before a message is sent. Without a copy the
 * message still goes out, and only its files can't be rewound. `replaces` is
 * the try it takes the place of.
 */
export async function saveCheckpoint(
  chatId: string,
  folder: string,
  turnId: string,
  replaces?: string
): Promise<void> {
  const args = { chatId, folder, turnId, replaces: replaces ?? null }
  await callDesktop("save_checkpoint", args, z.unknown()).catch(
    (error: unknown) =>
      console.warn("Couldn’t copy the files before a message:", error)
  )
}

/** `others` are the folders the other chats work in. */
export function fetchCheckpointState(
  chatId: string,
  folder: string,
  turnId: string,
  others: readonly string[]
): Promise<CheckpointState> {
  const args = { chatId, folder, turnId, others }
  return callDesktop("checkpoint_state", args, checkpointStateSchema)
}

/** Puts every file of a worktree back, or none when it fails. */
export async function restoreCheckpoint(
  chatId: string,
  folder: string,
  turnId: string,
  others: readonly string[]
): Promise<void> {
  const args = { chatId, folder, turnId, others }
  await callDesktop("restore_checkpoint", args, z.null())
}

/** Deletes the copies of some messages, or all of a chat's without any. */
export function dropCheckpoints(
  { id, folder, worktree }: Pick<ChatSummary, "id" | "folder" | "worktree">,
  turnIds?: readonly string[]
): void {
  // The worktree can be gone, and the project's checkout has the same refs. A
  // chat that left its worktree still has copies from there.
  if (!folder || (!worktree && turnIds)) return
  const args = { chatId: id, folder, turnIds: turnIds ?? null }
  callDesktop("delete_checkpoints", args, z.unknown()).catch((error: unknown) =>
    console.warn("Couldn’t delete the copies of a chat’s files:", error)
  )
}
