import { callDesktop } from "@/lib/desktop"
import { type Remotes, remoteKey } from "@/lib/settings/projects"
import {
  type LinkedProjects,
  projectRemoteSchema,
  type SyncedProject,
} from "@/models/synced-project"

const remoteSchema = projectRemoteSchema.nullable().catch(null)

/**
 * Reads where the folders of projects can be cloned from. One that can't be
 * read, like on a disk that isn't connected, has the remote it had last time.
 */
export async function readRemotes(
  folders: readonly string[],
  known: readonly SyncedProject[],
  linked: LinkedProjects
): Promise<Remotes> {
  const entries = await Promise.all(
    [...new Set(folders)].map(async (folder) => {
      const remote = await callDesktop(
        "folder_remote",
        { folder },
        remoteSchema
      ).catch(() => findKept(folder, known, linked))
      return [folder, remote] as const
    })
  )
  return Object.fromEntries(entries)
}

function findKept(
  folder: string,
  known: readonly SyncedProject[],
  linked: LinkedProjects
) {
  const key = Object.values(linked).find(({ folders }) => folders[folder])
    ?.folders[folder]
  return (
    known
      .flatMap(({ repositories }) => repositories)
      .find((remote) => remoteKey(remote) === key) ?? null
  )
}
