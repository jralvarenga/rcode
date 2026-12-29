import { useQuery } from "@tanstack/react-query"
import { GitBranch } from "lucide-react"

import { MarkedText } from "@/components/palette/marked-text"
import { useChatAgent } from "@/hooks/chat/use-chat-agent"
import { agentNames } from "@/lib/chat/options"
import type { PaletteItem } from "@/lib/palette/items"
import { markWords } from "@/lib/palette/match"
import { chatPreviewOptions } from "@/lib/palette/queries"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { formatRelativeTime } from "@/lib/utils"

interface Props {
  item: Extract<PaletteItem, { kind: "chats" | "messages" }>
  words: readonly string[]
}

/** What marks Markdown, which is only noise in a few plain lines. */
const MARKS = /\*\*|`+|^#{1,6}\s+/gm

/**
 * What was asked and answered in the highlighted chat, beside the palette:
 * where the search found it, or its last message. It has no controls, and it
 * isn't there when the window has no room for it.
 */
export function PalettePreview({ item, words }: Props) {
  const { chat } = item
  const match = item.kind === "messages" ? item.match : undefined
  const { data } = useQuery(chatPreviewOptions(chat.id, match?.turnId))
  const projects = useProjectStore((state) => state.projects)
  const agent = useChatAgent(chat)
  if (!data?.prompt && !data?.reply) return null

  const said = [
    { from: "You", text: data.prompt, className: "line-clamp-4" },
    {
      from: agent ? agentNames[agent] : "Agent",
      text: data.reply,
      className: "line-clamp-9",
    },
  ]
  return (
    <aside
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-full ml-3 hidden w-72 animate-appear flex-col gap-3 rounded-xl bg-popover p-4 ring-1 ring-foreground/10 motion-reduce:animate-none min-[1264px]:flex"
      key={item.id}
    >
      <p className="line-clamp-2 font-medium">{chat.title}</p>
      {said.map(({ from, text, className }) => {
        const plain = text?.replace(MARKS, "").trim()
        return plain ? (
          <div className="flex flex-col gap-1" key={from}>
            <p className="text-xs text-muted-foreground">{from}</p>
            <p
              className={`${className} leading-relaxed wrap-anywhere whitespace-pre-line`}
            >
              <MarkedText segments={markWords(plain, words)} />
            </p>
          </div>
        ) : null
      })}
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="shrink-0">
          {chat.folder ? workplaceName(projects, chat.folder) : "No project"}
        </span>
        {chat.branch && (
          <>
            <GitBranch className="ml-1 size-3 shrink-0" />
            <span className="truncate font-mono">{chat.branch}</span>
          </>
        )}
        <span className="ml-auto shrink-0 pl-1">
          {formatRelativeTime(match?.sentAt ?? chat.updatedAt)}
        </span>
      </div>
    </aside>
  )
}
