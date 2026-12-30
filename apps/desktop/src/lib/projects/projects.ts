import { folderName, insideFolder } from "@/lib/chat/workspaces"
import { suggestIcon } from "@/lib/projects/icons"
import type { Project } from "@/models/project"

export function findProject(
  projects: readonly Project[],
  folder: string | undefined
): Project | undefined {
  return folder === undefined
    ? undefined
    : projects.find(({ folders }) => folders.includes(folder))
}

/** The rest of a project's folders, where a chat's agent may work too. */
export function otherFolders(
  projects: readonly Project[],
  folder: string | undefined
): string[] {
  const folders = findProject(projects, folder)?.folders ?? []
  return folders.filter((other) => other !== folder)
}

/** Names a file by its place in the project, with its folder if it has more. */
export function projectPath({ folders }: Project, path: string): string {
  const folder = folders.find((folder) => insideFolder(path, folder))
  const inside = folder && insideFolder(path, folder)
  if (!inside) return path
  return folders.length > 1 ? `${folderName(folder)}/${inside}` : inside
}

/** A folder that has chats but wasn't added, described as a project. */
export function folderProject(folder: string): Project {
  return {
    id: folder,
    name: folderName(folder),
    icon: suggestIcon(folderName(folder)),
    folders: [folder],
    createdAt: 0,
  }
}

/** Names where a chat works: its project, and which folder if it has more. */
export function workplaceName(
  projects: readonly Project[],
  folder: string
): string {
  const project = findProject(projects, folder)
  if (!project) return folderName(folder)
  return project.folders.length > 1
    ? `${project.name} · ${folderName(folder)}`
    : project.name
}

/** Turns a project's name into one for its folder, like `my-app`. */
export function toFolderName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._]+/gu, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
}
