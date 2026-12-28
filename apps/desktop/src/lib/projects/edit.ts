import type { Project } from "@/models/project"

type Edited = Pick<Project, "name" | "icon" | "folders" | "isSynced">

/**
 * What someone changed in a project, on top of how it is now. A sync can change
 * it while its dialog is open, and saving never takes that back.
 */
export function applyEdit(
  before: Edited,
  after: Edited,
  current: Edited
): Edited {
  // In the order someone gave them, since new chats start in the first one.
  const folders = [
    ...after.folders.filter(
      (folder) =>
        current.folders.includes(folder) || !before.folders.includes(folder)
    ),
    ...current.folders.filter(
      (folder) =>
        !before.folders.includes(folder) && !after.folders.includes(folder)
    ),
  ]
  const isSwitched = (before.isSynced !== false) !== (after.isSynced !== false)
  return {
    name: after.name === before.name ? current.name : after.name,
    icon: after.icon === before.icon ? current.icon : after.icon,
    // A project always has one, even when both sides took out a different one.
    folders: folders.length ? folders : after.folders,
    isSynced: isSwitched ? after.isSynced : current.isSynced,
  }
}
