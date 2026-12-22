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
import { useMutation } from "@tanstack/react-query"
import { ArrowUpRight, Globe } from "lucide-react"
import { useMemo } from "react"

import { PieceIn } from "@/components/chat/piece-in"
import { describeSource, listSources, siteName } from "@/lib/chat/sources"
import { openExternal } from "@/lib/external"
import type { ChatTurn } from "@/models/chat"

interface Props {
  turn: ChatTurn
}

/** The pages behind a finished reply that used the web. */
export function ReplySources({ turn }: Props) {
  const opening = useMutation({ mutationFn: openExternal })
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
            {sources.map((source) => (
              <a
                href={source.url}
                key={source.url}
                onClick={(event) => {
                  event.preventDefault()
                  opening.mutate(source.url)
                }}
                title={source.url}
              >
                <TraceLine>
                  <TraceTitle>{describeSource(source)}</TraceTitle>
                  {source.title && (
                    <TraceDescription>{siteName(source.url)}</TraceDescription>
                  )}
                  <TraceIcon>
                    <ArrowUpRight />
                  </TraceIcon>
                </TraceLine>
              </a>
            ))}
          </Trace>
          {opening.error && (
            <p className="mt-2 text-sm text-destructive" role="alert">
              {opening.error.message}
            </p>
          )}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </PieceIn>
  )
}
