import { Kbd } from "@repo/ui/components/kbd"
import { memo } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { IssueStateIcon } from "@/components/issues/issue-state-icon"
import { PaletteRow } from "@/components/palette/palette-row"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ChatGlyph } from "@/components/sidebar/chat-place"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useChatAgent } from "@/hooks/chat/use-chat-agent"
import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import { agentNames } from "@/lib/chat/options"
import { readPullRequestUrl, shownLinks } from "@/lib/chat/pull-request-links"
import { formatKey } from "@/lib/issues/trackers"
import type { PaletteItem } from "@/lib/palette/items"
import { isSamePaletteItem, isSameWords } from "@/lib/palette/same-item"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { formatRelativeTime } from "@/lib/utils"

interface Props<Item extends PaletteItem = PaletteItem> {
  item: Item
  words: readonly string[]
  onOpen: (item: PaletteItem, event: Event) => void
}

type PropsOf<Kind extends PaletteItem["kind"]> = Props<
  Extract<PaletteItem, { kind: Kind }>
>

/**
 * One result of the palette, whichever its kind. It only renders again when
 * what it shows changes, not when another row is highlighted.
 */
export const PaletteResult = memo(
  PaletteResultContent,
  (before, after) =>
    before.onOpen === after.onOpen &&
    isSameWords(before.words, after.words) &&
    isSamePaletteItem(before.item, after.item)
)

function PaletteResultContent({ item, ...props }: Props) {
  switch (item.kind) {
    case "chats":
    case "messages":
      return <ChatResult item={item} {...props} />
    case "projects":
      return <ProjectResult item={item} {...props} />
    case "pullRequests":
      return <PullRequestResult item={item} {...props} />
    case "issues":
      return <IssueResult item={item} {...props} />
    case "actions":
      return <ActionResult item={item} {...props} />
  }
}

function ChatResult({ item, words, onOpen }: PropsOf<"chats" | "messages">) {
  const { chat } = item
  const match = item.kind === "messages" ? item.match : undefined
  const projects = useProjectStore((state) => state.projects)
  const agent = useChatAgent(chat)
  const [link] = shownLinks(chat)
  const pullRequest = link && readPullRequestUrl(link)
  const others = match ? match.hits - 1 : 0
  return (
    <PaletteRow
      details={
        <>
          {chat.archivedAt && <span>Archived</span>}
          {chat.isUnsent && <span>Draft</span>}
          {others > 0 && <span>{others} more</span>}
          {pullRequest && !match && (
            <span className="font-mono">#{pullRequest.number}</span>
          )}
          {agent && <AgentIcon agent={agent} className="size-3.5 opacity-75" />}
        </>
      }
      end={formatRelativeTime(match?.sentAt ?? chat.updatedAt)}
      icon={<ChatGlyph chat={chat} />}
      id={item.id}
      line={
        match && {
          from:
            match.source === "user"
              ? "You"
              : agent
                ? agentNames[agent]
                : "Agent",
          segments: match.snippet,
        }
      }
      onSelect={(event) => onOpen(item, event)}
      place={chat.folder && workplaceName(projects, chat.folder)}
      title={chat.title}
      words={words}
    />
  )
}

function ProjectResult({ item, words, onOpen }: PropsOf<"projects">) {
  const { name, recentChats, settledChats, snoozedChats } = item.project
  const count = recentChats.length + settledChats.length + snoozedChats.length
  return (
    <PaletteRow
      end={count === 1 ? "1 chat" : `${count} chats`}
      icon={<ProjectGlyph className="size-4" project={item.project} />}
      id={item.id}
      onSelect={(event) => onOpen(item, event)}
      title={name}
      words={words}
    />
  )
}

function PullRequestResult({ item, words, onOpen }: PropsOf<"pullRequests">) {
  const { title, number, repository, state, mergeable, updatedAt } =
    item.pullRequest
  return (
    <PaletteRow
      details={<span className="font-mono">#{number}</span>}
      end={formatRelativeTime(updatedAt)}
      icon={<PullRequestIcon mergeable={mergeable} state={state} />}
      id={item.id}
      onSelect={(event) => onOpen(item, event)}
      place={repository.split("/").at(-1)}
      title={title}
      words={words}
    />
  )
}

function IssueResult({ item, words, onOpen }: PropsOf<"issues">) {
  const { issue } = item
  return (
    <PaletteRow
      details={<span className="font-mono">{formatKey(issue)}</span>}
      end={formatRelativeTime(issue.updatedAt)}
      icon={<IssueStateIcon state={issue.state} />}
      id={item.id}
      onSelect={(event) => onOpen(item, event)}
      place={issue.place.split("/").at(-1)}
      title={issue.title}
      words={words}
    />
  )
}

function ActionResult({ item, words, onOpen }: PropsOf<"actions">) {
  const { title, place, icon: Icon, shortcut } = item.action
  return (
    <PaletteRow
      end={shortcut && <ActionKeys id={shortcut} />}
      icon={<Icon aria-hidden="true" />}
      id={item.id}
      onSelect={(event) => onOpen(item, event)}
      place={place}
      title={title}
      words={words}
    />
  )
}

function ActionKeys({ id }: { id: Parameters<typeof useShortcutLabel>[0] }) {
  const keys = useShortcutLabel(id)
  return keys ? <Kbd>{keys}</Kbd> : null
}
