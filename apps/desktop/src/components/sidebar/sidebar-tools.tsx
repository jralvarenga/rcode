import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { FolderPlus, type LucideIcon, Search, SquarePen, X } from "lucide-react"
import { useRef } from "react"

import { ChatFilter } from "@/components/sidebar/chat-filter"
import { openProjectDialog } from "@/lib/projects/dialog"
import type { ChatView } from "@/models/chat"

interface Props {
  query: string
  onQueryChange: (query: string) => void
  view: ChatView
  onViewChange: (view: ChatView) => void
  onNewChat: () => void
}

/** Searches the chats, chooses which are listed, and starts new things. */
export function SidebarTools({
  query,
  onQueryChange,
  view,
  onViewChange,
  onNewChat,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="flex shrink-0 items-center gap-0.5 px-2 pb-1.5">
      <div className="group/search relative min-w-0 flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-2 left-2 size-4 text-sidebar-foreground/60 transition-colors duration-100 group-focus-within/search:text-sidebar-foreground motion-reduce:transition-none"
        />
        <Input
          aria-label="Search chats"
          className="h-8 rounded-lg border-transparent bg-transparent pr-7 pl-8 text-sm shadow-none transition-colors duration-150 placeholder:text-sidebar-foreground/60 hover:bg-sidebar-accent/60 focus-visible:border-transparent focus-visible:bg-sidebar-accent focus-visible:ring-0 motion-reduce:transition-none dark:bg-transparent dark:hover:bg-sidebar-accent/60 dark:focus-visible:bg-sidebar-accent"
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            if (query) onQueryChange("")
            else event.currentTarget.blur()
          }}
          placeholder={view === "archived" ? "Search archived" : "Search"}
          ref={inputRef}
          value={query}
        />
        {query && (
          <Button
            aria-label="Clear search"
            className="absolute top-1 right-1 size-6 rounded-md text-sidebar-foreground/65 hover:bg-transparent hover:text-sidebar-accent-foreground dark:hover:bg-transparent"
            onClick={() => {
              onQueryChange("")
              inputRef.current?.focus()
            }}
            size="icon-xs"
            variant="ghost"
          >
            <X />
          </Button>
        )}
      </div>
      <ChatFilter label="Chats" onChange={onViewChange} view={view} />
      <Tool
        icon={FolderPlus}
        label="New project"
        onClick={() => openProjectDialog()}
      />
      <Tool icon={SquarePen} label="New chat" onClick={onNewChat} />
    </div>
  )
}

interface ToolProps {
  icon: LucideIcon
  label: string
  onClick: () => void
}

function Tool({ icon: Icon, label, onClick }: ToolProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        render={
          <Button
            className="size-7 rounded-lg text-sidebar-foreground/65 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground dark:hover:bg-sidebar-accent/60"
            onClick={onClick}
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}
