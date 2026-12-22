import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Link } from "@tanstack/react-router"

/** Shows for the address of a chat that isn't open anymore. */
export function ChatMissing() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>This chat isn’t here anymore</EmptyTitle>
        <EmptyDescription>
          Chats last until rcode closes or reloads.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button render={<Link to="/" />} size="sm" variant="outline">
          New chat
        </Button>
      </EmptyContent>
    </Empty>
  )
}
