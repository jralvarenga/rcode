import { HoverCardContent } from "@repo/ui/components/hover-card"
import {
  Box,
  Clock,
  Folder,
  FolderGit,
  Gauge,
  MessageCircle,
  PencilLine,
} from "lucide-react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import { describeLimit } from "@/lib/chat/limits"
import { relativePath } from "@/lib/chat/workspaces"
import { findProject, workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { formatNumber, hostOf } from "@/lib/pull-requests/hosts"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
}

/** The whole title of a chat, and where its agent works. */
export function ChatCard({ chat }: Props) {
  const { title, folder } = chat
  const place = workFolder(chat)
  const PlaceIcon = chat.worktree ? FolderGit : Folder
  const projects = useProjectStore((state) => state.projects)
  const project = findProject(projects, folder)
  const { pullRequests } = useChatPullRequests(chat)
  const Icon = folder ? Box : MessageCircle
  return (
    <HoverCardContent
      align="start"
      className="flex w-auto max-w-72 min-w-52 flex-col gap-2 rounded-xl p-3 motion-reduce:animate-none"
      side="right"
      sideOffset={8}
    >
      <p className="line-clamp-4 font-medium wrap-anywhere">{title}</p>
      <div className="flex flex-col gap-1.5 text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
        <p className="flex gap-2">
          {project ? (
            <ProjectGlyph icon={project.icon} />
          ) : (
            <Icon aria-hidden="true" />
          )}
          <span className="min-w-0 wrap-anywhere">
            {folder ? workplaceName(projects, folder) : "No project"}
          </span>
        </p>
        {place && (
          <p className="flex gap-2">
            <PlaceIcon aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">
              {relativePath(place, undefined)}
            </span>
          </p>
        )}
        {pullRequests.some(({ found }) => found) ? (
          <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
            {pullRequests.map(
              ({ url, found }) =>
                found && (
                  <p className="flex gap-2" key={url}>
                    <PullRequestIcon
                      mergeable={found.mergeable}
                      state={found.state}
                    />
                    <span className="min-w-0 wrap-anywhere">
                      {formatNumber(hostOf(found.url), found.number)}{" "}
                      {found.title}{" "}
                      <ConflictsBadge
                        mergeable={found.mergeable}
                        state={found.state}
                      />
                    </span>
                  </p>
                )
            )}
          </div>
        ) : null}
        {chat.limit && (
          <p className="flex gap-2 text-warning">
            <Gauge aria-hidden="true" />
            {describeLimit(chat.limit)}
          </p>
        )}
        {chat.hasDraft && (
          <p className="flex gap-2">
            <PencilLine aria-hidden="true" />
            Draft not sent
          </p>
        )}
        <p className="flex gap-2">
          <Clock aria-hidden="true" />
          {chat.updatedAt.toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </p>
      </div>
    </HoverCardContent>
  )
}
