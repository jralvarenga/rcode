import { createContext, type ReactNode, useContext } from "react"

import type { TaskRow } from "@/lib/chat/delegates"

const TasksContext = createContext<readonly TaskRow[]>([])

interface Props {
  tasks: readonly TaskRow[]
  children: ReactNode
}

/** The tasks a chat's agent handed out, read once for every reply. */
export function TasksProvider({ tasks, children }: Props) {
  return <TasksContext value={tasks}>{children}</TasksContext>
}

export function useTasks(): readonly TaskRow[] {
  return useContext(TasksContext)
}
