import { useChatStore } from "@/lib/chat/store"
import { insideFolder } from "@/lib/chat/workspaces"
import { useProjectStore } from "@/lib/projects/store"
import { refusal } from "@/lib/remote/rpc"
import { allChats, getHost } from "@/lib/remote/world"
import { fetchWorktrees } from "@/lib/worktrees/commands"
import { workFolder } from "@/lib/worktrees/workspace"

/** How long a folder git said isn't a worktree isn't asked about again. */
const ASK_AGAIN_MS = 5000

let worktrees: ReadonlySet<string> = new Set()
/** The folders those are worktrees of. */
let askedFor = ""
let askedAt = 0

/** The folders apps were told about: projects, where chats work, and home. */
function listedFolders(): Set<string> {
  const { projects } = useProjectStore.getState()
  return new Set([
    // Where apps are told that chats without a project are.
    getHost().home,
    ...projects.flatMap(({ folders }) => folders),
    ...allChats().flatMap(({ folder, worktree }) =>
      [folder, worktree].filter((path) => path !== undefined)
    ),
  ])
}

async function readWorktrees(listed: Set<string>): Promise<void> {
  askedAt = Date.now()
  askedFor = keyOf(listed)
  const { home } = getHost()
  const folders = [...listed].filter((folder) => folder !== home)
  const lists = await Promise.all(
    folders.map((folder) => fetchWorktrees(folder).catch(() => null))
  )
  worktrees = new Set(
    lists.flatMap((list) =>
      (list ?? []).flatMap(({ path, folder }) => [path, folder])
    )
  )
}

function keyOf(folders: Set<string>): string {
  return [...folders].sort().join("\0")
}

/** Forgets what git said, after a worktree was made or removed. */
export function forgetWorktrees(): void {
  worktrees = new Set()
  askedAt = 0
}

/**
 * Checks that a folder a device named is one rcode lists, or a worktree of
 * one. A device can't have anything run or read just anywhere.
 */
export async function requireFolder(cwd: string): Promise<string> {
  const folder = cwd.length > 1 ? cwd.replace(/\/+$/, "") || "/" : cwd
  const listed = listedFolders()
  if (listed.has(folder)) return folder
  // The worktrees of a project that was removed go with it.
  const isStale = askedFor !== keyOf(listed)
  if (!isStale && worktrees.has(folder)) return folder
  if (isStale || Date.now() - askedAt > ASK_AGAIN_MS) {
    await readWorktrees(listed)
    if (worktrees.has(folder)) return folder
  }
  throw refusal("This folder isn’t one of rcode’s projects.")
}

/** The same, for git and diffs. Home is only there to open terminals in. */
export async function requireCheckout(cwd: string): Promise<string> {
  const folder = await requireFolder(cwd)
  if (folder === getHost().home) {
    throw refusal("Your home folder isn’t a project.")
  }
  return folder
}

/** Refuses to change what is checked out under an agent that is working. */
export function requireIdle(folder: string): void {
  const isBusy = Object.values(useChatStore.getState().chats).some((chat) => {
    const place = workFolder(chat)
    if (!place || chat.turns.at(-1)?.status !== "running") return false
    return (
      place === folder ||
      insideFolder(place, folder) !== undefined ||
      insideFolder(folder, place) !== undefined
    )
  })
  if (isBusy) {
    throw new Error("An agent is working in this checkout. Stop it first.")
  }
}
