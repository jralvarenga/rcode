import { createContext, type ReactNode, useContext, useMemo } from "react"

type Workspace = {
  chatId: string
  /** Missing for a chat without a project. */
  folder: string | undefined
}

const WorkspaceContext = createContext<Workspace | undefined>(undefined)

interface Props extends Workspace {
  children: ReactNode
}

/** Tells what an agent writes which folder its paths belong to. */
export function WorkspaceProvider({ chatId, folder, children }: Props) {
  const workspace = useMemo(() => ({ chatId, folder }), [chatId, folder])
  return <WorkspaceContext value={workspace}>{children}</WorkspaceContext>
}

export function useWorkspace(): Workspace | undefined {
  return useContext(WorkspaceContext)
}
