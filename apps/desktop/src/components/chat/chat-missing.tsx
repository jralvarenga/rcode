import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Link } from "@tanstack/react-router"

import { CatMascot } from "@/components/mascot/cat-mascot"
import { startNewChat } from "@/lib/chat/drafts"

/** Shows for the address of a chat that isn't open anymore. */
export function ChatMissing() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia>
          <CatMascot animation="look-around" size={96} />
        </EmptyMedia>
        <EmptyTitle>This chat isn’t here</EmptyTitle>
        <EmptyDescription>
          It may have been a draft that was never sent.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          render={<Link onClick={startNewChat} to="/new" />}
          size="sm"
          variant="outline"
        >
          New chat
        </Button>
      </EmptyContent>
    </Empty>
  )
}
