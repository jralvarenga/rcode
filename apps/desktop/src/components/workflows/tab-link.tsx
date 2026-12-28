import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { runTab, workflowTab } from "@/lib/chat/tabs"

export type WorkflowTarget = { runId: string } | { workflowId: string }

interface Props {
  target: WorkflowTarget
  className?: string
  children: ReactNode
}

/**
 * A link to a run or a workflow, which opens in a tab like a pull request: a
 * plain click in the preview tab, a double-click to keep it, and ⌘-click or a
 * middle click behind this one.
 */
export function TabLink({ target, className, children }: Props) {
  const { linkClick, keep, openInBackground } = useTabActions()
  const isRun = "runId" in target
  const tab = isRun ? runTab(target.runId) : workflowTab(target.workflowId)
  const link = isRun
    ? ({ to: "/workflows/runs/$runId", params: target } as const)
    : ({ to: "/workflows/$workflowId", params: target } as const)
  return (
    <Link
      {...link}
      className={className}
      draggable={false}
      onAuxClick={(event) => {
        if (event.button !== 1) return
        event.preventDefault()
        openInBackground(tab)
      }}
      onClick={linkClick(tab)}
      onDoubleClick={() => keep(tab)}
      // A middle click doesn't start the browser's autoscroll.
      onMouseDown={(event) => {
        if (event.button === 1) event.preventDefault()
      }}
    >
      {children}
    </Link>
  )
}
