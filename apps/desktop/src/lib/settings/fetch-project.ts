import { folderName } from "@/lib/chat/workspaces"
import { callDesktop } from "@/lib/desktop"
import { cloneRepository } from "@/lib/projects/folders"
import { findProject } from "@/lib/projects/projects"
import { parseRepository } from "@/lib/projects/repository"
import { saveProject, useProjectStore } from "@/lib/projects/store"
import { remoteKey } from "@/lib/settings/projects"
import { describeRepository } from "@/lib/settings/repository"
import type { Project } from "@/models/project"
import {
  type ProjectRemote,
  projectRemoteSchema,
  type SyncedProject,
} from "@/models/synced-project"

interface CloneOptions {
  /** Names the clone, to cancel it. */
  id: string
  parent: string
  onProgress: (line: string) => void
}

/** Reads the remote of a folder, and fails when the folder isn't there. */
function readRemote(folder: string): Promise<ProjectRemote | null> {
  return callDesktop(
    "folder_remote",
    { folder },
    projectRemoteSchema.nullable()
  )
}

/** Clones the repositories, each once, and returns the folder of each remote. */
export async function cloneRemotes(
  remotes: readonly ProjectRemote[],
  here: readonly string[],
  options: CloneOptions
): Promise<string[]> {
  // A repository can be here already, for another folder of the project.
  const clones = new Map<string, string>()
  for (const folder of here) {
    const remote = await readRemote(folder).catch(() => null)
    if (!remote) continue
    const root = remote.path ? folder.slice(0, -remote.path.length - 1) : folder
    clones.set(remoteKey({ url: remote.url }), root)
  }
  const folders: string[] = []
  for (const remote of remotes) {
    const { url, path } = remote
    const key = remoteKey({ url })
    const root = clones.get(key) ?? (await cloneOne(url, options))
    clones.set(key, root)
    const folder = path ? `${root}/${path}` : root
    const found = await readRemote(folder)
    // A link in the repository could lead anywhere on this computer.
    if (!found || remoteKey(found) !== remoteKey(remote)) {
      throw new Error(
        `${describeRepository(url).name} has no folder “${path ?? ""}” of its own.`
      )
    }
    folders.push(folder)
  }
  return folders
}

/**
 * Clones a repository, or returns the clone there is already, like the one of
 * a try that stopped halfway. Another folder with its name isn't touched.
 */
async function cloneOne(url: string, options: CloneOptions): Promise<string> {
  const { name: path } = describeRepository(url)
  const name = parseRepository(url)?.name ?? path
  const names = [name, path.replaceAll("/", "-")]
  for (const name of names) {
    const folder = `${options.parent}/${name}`
    // It fails when there is no folder.
    const found = await readRemote(folder).catch(() => undefined)
    if (found === undefined) return cloneRepository({ ...options, url, name })
    if (found && remoteKey(found) === remoteKey({ url })) return folder
  }
  throw new Error(
    `${options.parent} already has folders named ${names.join(" and ")}.`
  )
}

/** Keeps the folders that are of these remotes, and refuses any other. */
export async function checkFolders(
  folders: readonly string[],
  remotes: readonly ProjectRemote[]
): Promise<void> {
  const keys = new Set(remotes.map(remoteKey))
  for (const folder of folders) {
    const remote = await readRemote(folder)
    if (remote && keys.has(remoteKey(remote))) continue
    const names = remotes.map(({ url }) => describeRepository(url).name)
    throw new Error(
      `“${folderName(folder)}” isn’t a clone of ${names.join(" or ")}.`
    )
  }
}

/** Adds folders to a synced project, which starts to be on this computer. */
export async function addFetched(
  entry: SyncedProject,
  project: Project | undefined,
  folders: readonly string[]
): Promise<Project> {
  const { projects } = useProjectStore.getState()
  const current = projects.find(({ id }) => id === (project?.id ?? entry.id))
  for (const folder of folders) {
    const owner = findProject(projects, folder)
    if (owner && owner.id !== current?.id) {
      throw new Error(
        `The folder “${folderName(folder)}” already belongs to the project “${owner.name}”.`
      )
    }
  }
  const saved: Project = {
    ...(current ?? {
      id: entry.id,
      name: entry.name,
      icon: entry.icon,
      // Nobody has read them on this computer yet.
      scripts: entry.scripts?.map((script) => ({ ...script, isPending: true })),
      createdAt: Date.now(),
    }),
    folders: [...new Set([...(current?.folders ?? []), ...folders])],
  }
  await saveProject(saved)
  return saved
}
