import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Workflow } from "lucide-react"

import { useOpenNewChat } from "@/hooks/chat/use-new-chat"

/** How to get a first workflow: an agent makes it. */
export function WorkflowsEmpty() {
  const startNew = useOpenNewChat()
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Workflow />
        </EmptyMedia>
        <EmptyTitle>No workflows yet</EmptyTitle>
        <EmptyDescription>
          Ask an agent for one, like “Make a workflow that reviews each new pull
          request, waits for my approval, and then fixes what it found.”
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={() => startNew()}>New chat</Button>
      </EmptyContent>
    </Empty>
  )
}
