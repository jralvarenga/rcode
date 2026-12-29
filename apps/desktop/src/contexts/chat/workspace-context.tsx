import { createContext, type ReactNode, useContext, useMemo } from "react"

type Workspace = {
  chatId: string
  /**
   * The chat whose own folder it works in without a project, when that isn't
   * this one: a side chat works in its chat's.
   */
  folderChatId?: string
  /** Missing for a chat without a project. */
  folder: string | undefined
  /** Where its relative paths start, when that isn't the folder. */
  base?: string
  /** The project's own folder, when `folder` is a worktree of it. */
  projectFolder?: string
}

const WorkspaceContext = createContext<Workspace | undefined>(undefined)

interface Props extends Workspace {
  children: ReactNode
}

/** Tells what an agent writes which folder its paths belong to. */
export function WorkspaceProvider({
  chatId,
  folderChatId,
  folder,
  base,
  projectFolder = folder,
  children,
}: Props) {
  const workspace = useMemo(
    () => ({ chatId, folderChatId, folder, base, projectFolder }),
    [chatId, folderChatId, folder, base, projectFolder]
  )
  return <WorkspaceContext value={workspace}>{children}</WorkspaceContext>
}

/** Keeps code inside a web link from becoming a second thing to click. */
export function WithoutWorkspace({ children }: { children: ReactNode }) {
  return <WorkspaceContext value={undefined}>{children}</WorkspaceContext>
}

export function useWorkspace(): Workspace | undefined {
  return useContext(WorkspaceContext)
}
