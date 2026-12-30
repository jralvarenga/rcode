import { FolderGit, MessageCircle, Pin } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ChatPullRequest } from "@/components/sidebar/chat-pull-request"
import { useChatAgent } from "@/hooks/chat/use-chat-agent"
import {
  findProject,
  folderProject,
  workplaceName,
} from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
}

interface PlaceProps extends Props {
  /** Lets the row's link be described by it. */
  id: string
  /** Shows its branch instead of the project it's under. */
  isGrouped?: boolean
}

/** The icon of the project a chat is in, or a message without one. */
export function ChatGlyph({ chat: { folder } }: Props) {
  const projects = useProjectStore((state) => state.projects)
  if (!folder) {
    return (
      <MessageCircle
        aria-hidden="true"
        className="size-3.5 shrink-0 text-sidebar-foreground/55"
      />
    )
  }
  const project = findProject(projects, folder) ?? folderProject(folder)
  return <ProjectGlyph className="size-3.5" project={project} />
}

/** A chat's second line: its project or branch, then its pull request and agent. */
export function ChatPlace({ chat, id, isGrouped = false }: PlaceProps) {
  const { folder, worktree, branch, isPinned } = chat
  const projects = useProjectStore((state) => state.projects)
  const agent = useChatAgent(chat)
  return (
    <div
      className="flex h-5 items-center gap-1.5 text-xs text-sidebar-foreground/65"
      id={id}
    >
      {!isGrouped && <ChatGlyph chat={chat} />}
      {isPinned && (
        <Pin
          aria-label="Pinned"
          className="size-3 shrink-0 animate-appear motion-reduce:animate-none"
          role="img"
        />
      )}
      {isGrouped ? (
        <span className="min-w-0 truncate font-mono">{branch}</span>
      ) : (
        <span className="min-w-0 truncate">
          {folder ? workplaceName(projects, folder) : "No project"}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-1">
        {worktree && (
          <FolderGit
            aria-label="In a worktree"
            className="size-3.5 shrink-0"
            role="img"
          />
        )}
        <ChatPullRequest chat={chat} />
        {agent && <AgentIcon agent={agent} className="size-3.5 opacity-75" />}
      </span>
    </div>
  )
}
