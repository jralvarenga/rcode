import { Marker, MarkerContent } from "@repo/ui/components/marker"
import { cn } from "@repo/ui/lib/utils"
import { memo, useMemo } from "react"
import { AgentIcon } from "@/components/agent-icon"
import { PieceIn } from "@/components/chat/piece-in"
import { ActivityBlock } from "@/components/chat/reply/activity-block"
import { PlanBlock } from "@/components/chat/reply/plan-block"
import { ReplyActions } from "@/components/chat/reply/reply-actions"
import { ReplyText } from "@/components/chat/reply/reply-text"
import { TurnOutcome } from "@/components/chat/reply/turn-outcome"
import { TextIn } from "@/components/chat/text-in"
import { type ReplyBlock, toBlocks } from "@/lib/chat/activity"
import type { ChatTurn } from "@/models/chat"

/** Lets the sent message leave the composer first. */
const afterSending = "[--text-in-delay:180ms]"

interface Props {
  turn: ChatTurn
  folder: string | undefined
  /** Names the model. A checkpoint names the ones that take over later. */
  showsModel: boolean
  isLast: boolean
  /** Whether the agent waits for an answer. */
  isBlocked: boolean
  onRetry: () => void
}

/** Everything an agent did and said to answer one message, in order. */
export const ChatReply = memo(function ChatReply({
  turn,
  folder,
  showsModel,
  isLast,
  isBlocked,
  onRetry,
}: Props) {
  const blocks = useMemo(() => toBlocks(turn.parts), [turn.parts])
  const isRunning = turn.status === "running"
  const last = blocks.at(-1)
  // Before the first sign of life, and after a plan or a notice.
  const isWaiting =
    isRunning && last?.type !== "activity" && last?.type !== "text"

  function renderBlock(block: ReplyBlock) {
    const isActive = isRunning && block === last
    switch (block.type) {
      case "text":
        return <ReplyText isLive={isActive && !block.endedAt} part={block} />
      case "activity":
        return (
          <ActivityBlock
            allParts={turn.parts}
            folder={folder}
            isActive={isActive}
            isBlocked={isBlocked}
            parts={block.parts}
            startedAt={block.startedAt}
          />
        )
      case "plan":
        return <PlanBlock isActive={isRunning} steps={block.steps} />
      case "notice":
        return (
          <Marker>
            <MarkerContent>
              <TextIn>{block.text}</TextIn>
            </MarkerContent>
          </Marker>
        )
    }
  }

  return (
    <div
      aria-busy={isRunning}
      className="group/reply flex min-w-0 flex-col gap-4 px-1"
    >
      {showsModel && (
        <div
          className={cn(
            afterSending,
            "-mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground"
          )}
        >
          <PieceIn className="flex">
            <AgentIcon agent={turn.model.agent} />
          </PieceIn>
          <TextIn>{turn.model.name}</TextIn>
        </div>
      )}
      {blocks.map((block) => (
        <div className="min-w-0" key={`${block.type}-${block.id}`}>
          {renderBlock(block)}
        </div>
      ))}
      {isWaiting && (
        <div className={afterSending}>
          <ActivityBlock
            allParts={turn.parts}
            folder={folder}
            isActive
            isBlocked={isBlocked}
            parts={[]}
            startedAt={turn.startedAt}
          />
        </div>
      )}
      <TurnOutcome onRetry={isLast ? onRetry : undefined} turn={turn} />
      <ReplyActions isLast={isLast} turn={turn} />
    </div>
  )
})
