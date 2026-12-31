import { Marker, MarkerContent } from "@repo/ui/components/marker"
import { cn } from "@repo/ui/lib/utils"
import { memo, useMemo } from "react"
import { AgentIcon } from "@/components/agent-icon"
import { PieceIn } from "@/components/chat/piece-in"
import { PlanCard } from "@/components/chat/plan-document"
import { ActivityBlock } from "@/components/chat/reply/activity-block"
import { PlanBlock } from "@/components/chat/reply/plan-block"
import { ReplyActions } from "@/components/chat/reply/reply-actions"
import { ReplyChanges } from "@/components/chat/reply/reply-changes"
import { ReplyHtml } from "@/components/chat/reply/reply-html"
import { ReplySources } from "@/components/chat/reply/reply-sources"
import { ReplyText } from "@/components/chat/reply/reply-text"
import { SubagentBranch } from "@/components/chat/reply/subagent-branch"
import { TaskBranch } from "@/components/chat/reply/task-branch"
import { TurnOutcome } from "@/components/chat/reply/turn-outcome"
import {
  describeDeletedSteps,
  type ReplyBlock,
  toBlocks,
  waitBlock,
} from "@/lib/chat/activity"
import { toPlan } from "@/lib/chat/plans"
import type { ChatTurn } from "@/models/chat"

/** Lets the sent message leave the composer first. */
const afterSending = "[--appear-delay:180ms]"

interface Props {
  chatId: string
  turn: ChatTurn
  folder: string | undefined
  /** Names the model. A checkpoint names the ones that take over later. */
  showsModel: boolean
  isLast: boolean
  /** Whether the agent waits for an answer. */
  isBlocked: boolean
  /** What is being done before the agent can start. */
  preparing?: string
  /** Whether the chat's agent is working, on this or on a later message. */
  isBusy: boolean
  /** Whether a plan limit ended it, and the chat still waits for it. */
  isLimited: boolean
  /** Both are left out where the chat can't change. */
  onRetry: (() => void) | undefined
  onUndo: ((turnId: string) => Promise<void>) | undefined
  /** Asks to go back to before the message. */
  onRewind: ((turnId: string) => void) | undefined
}

/** Everything an agent did and said to answer one message, in order. */
export const ChatReply = memo(function ChatReply({
  chatId,
  turn,
  folder,
  showsModel,
  isLast,
  isBlocked,
  preparing,
  isBusy,
  isLimited,
  onRetry,
  onUndo,
  onRewind,
}: Props) {
  const isRunning = turn.status === "running"
  const blocks = useMemo(() => {
    const blocks = toBlocks(turn.parts)
    const lastBlock = blocks.at(-1)
    const type = lastBlock?.type
    // Subagents at work are a sign of life, ones that finished aren't.
    const isDelegating =
      lastBlock?.type === "subagents" &&
      lastBlock.parts.some(
        (part) => part.type === "tool" && part.tool.status === "running"
      )
    // Before the first sign of life, and after a plan or a notice.
    const isWaiting =
      isRunning && type !== "activity" && type !== "text" && !isDelegating
    if (!isWaiting) return blocks
    return [...blocks, waitBlock(turn.parts, blocks, turn.startedAt)]
  }, [turn, isRunning])
  const last = blocks.at(-1)

  function renderBlock(block: ReplyBlock) {
    const isActive = isRunning && block === last
    switch (block.type) {
      case "html":
        return <ReplyHtml part={block} />
      case "text":
        return (
          <ReplyText
            isLive={isActive && !block.endedAt}
            part={block}
            turnId={turn.id}
          />
        )
      case "activity":
        return (
          <ActivityBlock
            allParts={turn.parts}
            folder={folder}
            isActive={isActive}
            isBlocked={isBlocked}
            preparing={preparing}
            parts={block.parts}
            startedAt={block.startedAt}
          />
        )
      case "subagents":
        return <SubagentBranch allParts={turn.parts} parts={block.parts} />
      case "plan":
        return (
          <PlanBlock
            explanation={block.explanation}
            isActive={isRunning}
            steps={block.steps}
          />
        )
      case "planDocument":
        return block.text.trim() ? (
          <PlanCard chatId={chatId} plan={toPlan(turn, block)} />
        ) : null
      case "notice":
        return (
          <Marker>
            <MarkerContent>{block.text}</MarkerContent>
          </Marker>
        )
    }
  }

  return (
    <div
      aria-busy={isRunning}
      className="group/actions flex min-w-0 flex-col gap-4 px-1"
    >
      {showsModel && (
        <PieceIn
          className={cn(
            afterSending,
            "-mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground"
          )}
        >
          <AgentIcon agent={turn.model.agent} />
          {turn.model.name}
        </PieceIn>
      )}
      {blocks.map((block, index) =>
        block.type === "text" ? (
          <div className="min-w-0" key={`text-${block.id}`}>
            {renderBlock(block)}
          </div>
        ) : (
          <PieceIn
            className={cn("min-w-0", index === 0 && afterSending)}
            key={`${block.type}-${block.id}`}
          >
            {renderBlock(block)}
          </PieceIn>
        )
      )}
      {turn.deletedSteps ? (
        <p className="text-xs text-muted-foreground">
          {describeDeletedSteps(turn.deletedSteps)}
        </p>
      ) : null}
      <TaskBranch turnId={turn.id} />
      <TurnOutcome
        isLimited={isLimited}
        onRetry={isLast ? onRetry : undefined}
        turn={turn}
      />
      <ReplySources turn={turn} />
      <ReplyChanges
        folder={folder}
        isBusy={isBusy}
        onRewind={onRewind}
        onUndo={onUndo}
        turn={turn}
      />
      <ReplyActions chatId={chatId} isLast={isLast} turn={turn} />
    </div>
  )
})
