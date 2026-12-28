import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Link } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { Workflow } from "lucide-react"

import { WorkflowsFailed } from "@/components/workflows/workflows-failed"
import { useWorkflowStore } from "@/lib/workflows/store"

interface Props {
  title: string
  children: string
}

/** For a tab whose workflow or run isn't there: not read yet, or gone. */
export function WorkflowMissing({ title, children }: Props) {
  const { isLoaded, isFailed } = useWorkflowStore()
  if (isFailed) return <WorkflowsFailed />
  if (isTauri() && !isLoaded) {
    return (
      <div
        aria-label="Reading your workflows"
        className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 pt-6"
        role="status"
      >
        <Skeleton className="h-6 w-2/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
    )
  }
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Workflow />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button render={<Link to="/workflows" />} size="sm" variant="outline">
          All workflows
        </Button>
      </EmptyContent>
    </Empty>
  )
}
