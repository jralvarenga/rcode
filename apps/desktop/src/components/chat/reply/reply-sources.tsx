import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import { Globe } from "lucide-react"
import { useMemo } from "react"

import { PieceIn } from "@/components/chat/piece-in"
import { WebLinkIcon } from "@/components/chat/reply/web-link-icon"
import { describeSource, listSources } from "@/lib/chat/sources"
import { describeWebLink } from "@/lib/chat/web-links"
import { openLink } from "@/lib/external"
import type { ChatTurn } from "@/models/chat"

interface Props {
  turn: ChatTurn
}

/** The pages behind a finished reply that used the web. */
export function ReplySources({ turn }: Props) {
  const sources = useMemo(() => listSources(turn.parts), [turn.parts])
  if (turn.status === "running" || !sources.length) return null

  return (
    <PieceIn>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <Globe />
            </TraceIcon>
            <TraceTitle>
              {sources.length} {sources.length === 1 ? "source" : "sources"}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Trace>
            {sources.map((source) => {
              const web = describeWebLink(source.url)
              return (
                <a
                  href={source.url}
                  key={source.url}
                  onClick={(event) => {
                    event.preventDefault()
                    openLink(source.url)
                  }}
                  title={source.url}
                >
                  <TraceLine className="text-link">
                    <TraceIcon>
                      <WebLinkIcon favicon={web?.favicon} host={web?.host} />
                    </TraceIcon>
                    <TraceTitle className="in-[a:hover]:underline">
                      {describeSource(source)}
                    </TraceTitle>
                    {source.title && (
                      <TraceDescription>{web?.site}</TraceDescription>
                    )}
                  </TraceLine>
                </a>
              )
            })}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </PieceIn>
  )
}
