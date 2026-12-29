import { folderName } from "@/lib/chat/workspaces"
import { fetchRepository } from "@/lib/computers/commands"
import type { Place } from "@/lib/computers/requests"
import { useProjectStore } from "@/lib/projects/store"

/** Says which project a folder is of, in a way another computer understands. */
export async function placeOfFolder(folder: string): Promise<Place> {
  const repository = await fetchRepository(folder).catch(() => null)
  if (!repository) {
    throw new Error(
      `${folderName(folder)} has no git remote, so another computer can’t have the same project.`
    )
  }
  return { repository, folderName: folderName(folder) }
}

/** Finds the folder of this computer's project of the same repository. */
export async function findPlace({
  repository,
  folderName: wanted,
}: Place): Promise<string> {
  const folders = useProjectStore
    .getState()
    .projects.flatMap(({ folders }) => folders)
  const keys = await Promise.all(
    folders.map((folder) => fetchRepository(folder).catch(() => null))
  )
  const found = folders.filter((_, index) => keys[index] === repository)
  const folder =
    found.find((folder) => folderName(folder) === wanted) ?? found[0]
  if (!folder) {
    throw new Error(
      `There is no project of ${repository} there. Add it to rcode on that computer first.`
    )
  }
  return folder
}
