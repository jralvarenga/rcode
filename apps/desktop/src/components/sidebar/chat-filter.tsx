import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { Archive, ListFilter, MessageCircle } from "lucide-react"

import type { ChatView } from "@/models/chat"

interface Props {
  /** The section it filters, for screen readers. */
  label: string
  view: ChatView
  onChange: (view: ChatView) => void
}

/** Chooses which chats a sidebar section lists. */
export function ChatFilter({ label, view, onChange }: Props) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={`Filter ${label.toLowerCase()}`}
            className={cn(
              "size-6 rounded-md text-sidebar-foreground/65 hover:text-sidebar-accent-foreground",
              view === "archived" &&
                "bg-sidebar-accent text-sidebar-accent-foreground"
            )}
            size="icon-xs"
            title="Filter"
            variant="ghost"
          />
        }
      >
        <ListFilter />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuRadioGroup
          onValueChange={(next) =>
            onChange(next === "archived" ? "archived" : "active")
          }
          value={view}
        >
          <DropdownMenuRadioItem closeOnSelect value="active">
            <MessageCircle className="text-muted-foreground" />
            Active
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnSelect value="archived">
            <Archive className="text-muted-foreground" />
            Archived
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
