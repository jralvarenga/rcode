import { useHost } from "@/lib/host/host"

/** Refuses what only works with the files of this computer. */
export function assertHere(): void {
  const { computer } = useHost.getState()
  if (!computer) return
  throw new Error(
    `This window shows the chats of ${computer.name}, and its folders can’t be picked from here. Clone a repository, or add the project there.`
  )
}
