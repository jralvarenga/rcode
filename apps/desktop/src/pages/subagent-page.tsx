import { Bubble, BubbleContent } from "@repo/ui/components/bubble"
import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@repo/ui/components/empty"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@repo/ui/components/message-scroller"
import {
  Trace,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import { cn } from "@repo/ui/lib/utils"
import { ArrowLeft, Bot } from "lucide-react"
import { useMemo, useState } from "react"
import { PieceIn } from "@/components/chat/piece-in"
import { Markdown } from "@/components/chat/reply/markdown"
import { SubagentBranch } from "@/components/chat/reply/subagent-branch"
import { ToolRow } from "@/components/chat/reply/tool-row"
import { WorkingRing } from "@/components/working-ring"
import { ArrivalProvider } from "@/contexts/chat/arrival-context"
import { WorkspaceProvider } from "@/contexts/chat/workspace-context"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { formatDuration } from "@/lib/chat/activity"
import { useChatStore } from "@/lib/chat/store"
import {
  findSubagent,
  type Subagent,
  type SubagentStep,
  subagentTitle,
} from "@/lib/chat/subagents"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ToolPart } from "@/models/chat"

/** Shared, so a row without calls under it keeps its props. */
const NONE: ToolPart[] = []

interface Props {
  chatId: string
  agentId: string
}

/**
 * What a subagent was asked, what it did and what it answered, as it happens.
 * It can't be written to: a subagent answers to the agent that started it.
 */
export function SubagentPage({ chatId, agentId }: Props) {
  const chat = useChatStore(({ chats }) => chats[chatId])
  const subagent = useMemo(
    () => (chat ? findSubagent(chat, agentId) : undefined),
    [chat, agentId]
  )

  if (!chat || !subagent) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>This subagent isn’t here</EmptyTitle>
          <EmptyDescription>
            Its chat may have been deleted, or it hasn’t loaded yet.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <WorkspaceProvider
      chatId={chatId}
      folder={workFolder(chat)}
      projectFolder={chat.folder}
    >
      <SubagentView
        chatId={chatId}
        chatTitle={chat.title}
        folder={workFolder(chat)}
        subagent={subagent}
      />
    </WorkspaceProvider>
  )
}

interface ViewProps {
  chatId: string
  chatTitle: string
  folder: string | undefined
  subagent: Subagent
}

function SubagentView({ chatId, chatTitle, folder, subagent }: ViewProps) {
  const { part, turn, steps } = subagent
  const { tool, startedAt, endedAt } = part
  const [openedAt] = useState(Date.now)
  const { goTo } = useTabActions()
  const elapsed = useElapsed(startedAt, endedAt)
  const isRunning = tool.status === "running"
  const isFailed = tool.status === "failed" || tool.status === "declined"
  const title = subagentTitle(part)
  const prompt = tool.prompt?.trim() || tool.subject

  // A subagent's own calls can start subagents too.
  const nested = useMemo(() => {
    const calls = new Map<string, ToolPart[]>()
    for (const child of turn.parts) {
      if (child.type !== "tool" || !child.tool.parentId) continue
      calls.set(child.tool.parentId, [
        ...(calls.get(child.tool.parentId) ?? []),
        child,
      ])
    }
    return calls
  }, [turn.parts])
  const groups = useMemo(() => groupSteps(steps), [steps])
  const lastText = steps.findLast((step) => step.type === "subagentText")
  // The answer it gave back, unless its last message already says it.
  const answer = tool.output?.trim()
  const showsAnswer =
    !isRunning &&
    Boolean(answer) &&
    (lastText?.type !== "subagentText" || lastText.text.trim() !== answer)

  return (
    <ArrivalProvider startsNew={startedAt >= openedAt}>
      <MessageScrollerProvider autoScroll defaultScrollPosition="last-anchor">
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport
            aria-label={`Subagent: ${title}`}
            className="[scrollbar-gutter:auto]"
          >
            <MessageScrollerContent className="mx-auto w-full max-w-[688px] gap-6 px-6 pt-6 pb-8">
              <MessageScrollerItem messageId="header">
                <header className="flex flex-col gap-3">
                  <Button
                    className="-ml-2 w-fit max-w-full text-muted-foreground"
                    onClick={() => void goTo(chatId)}
                    size="xs"
                    variant="ghost"
                  >
                    <ArrowLeft aria-hidden="true" />
                    <span className="truncate">{chatTitle}</span>
                  </Button>
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      {isRunning ? (
                        <WorkingRing />
                      ) : (
                        <Bot aria-hidden="true" className="size-4" />
                      )}
                    </span>
                    <div className="flex min-w-0 flex-col">
                      <h1 className="truncate text-base font-medium">
                        {title}
                      </h1>
                      <p className="truncate text-xs text-muted-foreground">
                        {tool.agent ?? "Subagent"} · {turn.model.name}
                      </p>
                    </div>
                  </div>
                </header>
              </MessageScrollerItem>
              <MessageScrollerItem messageId="prompt" scrollAnchor>
                <div className="flex justify-end">
                  <Bubble align="end" variant="muted">
                    <BubbleContent className="max-h-80 scroll-fade overflow-y-auto rounded-2xl px-3.5 text-sm leading-relaxed whitespace-pre-wrap">
                      {prompt}
                    </BubbleContent>
                  </Bubble>
                </div>
              </MessageScrollerItem>
              <MessageScrollerItem messageId="work">
                <div className="flex min-w-0 flex-col gap-4 px-1">
                  {groups.map((group) =>
                    group.type === "subagentText" ? (
                      <PieceIn key={group.id}>
                        <Markdown isStreaming={false} text={group.text} />
                      </PieceIn>
                    ) : group.type === "subagents" ? (
                      // Its own subagents open in their own tabs.
                      <SubagentBranch
                        allParts={turn.parts}
                        key={group.id}
                        parts={group.parts}
                      />
                    ) : (
                      <Trace key={group.id}>
                        {group.parts.map((step) => (
                          <PieceIn key={step.id}>
                            <ToolRow
                              folder={folder}
                              isLatest={isRunning && step === steps.at(-1)}
                              nested={nested.get(step.id) ?? NONE}
                              part={step}
                            />
                          </PieceIn>
                        ))}
                      </Trace>
                    )
                  )}
                  {showsAnswer && answer && (
                    <PieceIn>
                      <Markdown isStreaming={false} text={answer} />
                    </PieceIn>
                  )}
                  <TraceLine
                    className={cn(isFailed && "text-destructive")}
                    status={isRunning ? "running" : undefined}
                  >
                    <TraceTitle>
                      {isRunning
                        ? "Working"
                        : isFailed
                          ? tool.status === "declined"
                            ? "Declined"
                            : "Failed"
                          : "Finished"}
                    </TraceTitle>
                    {(!isRunning || elapsed >= 3000) && (
                      <TraceDescription>
                        {formatDuration(elapsed)}
                      </TraceDescription>
                    )}
                  </TraceLine>
                </div>
              </MessageScrollerItem>
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton className="rounded-full shadow-sm" />
        </MessageScroller>
      </MessageScrollerProvider>
    </ArrivalProvider>
  )
}

type StepGroup =
  | Extract<SubagentStep, { type: "subagentText" }>
  | { type: "tools" | "subagents"; id: string; parts: ToolPart[] }

/**
 * Puts calls made one after another in one list, and subagents started one
 * after another in one branch, between messages.
 */
function groupSteps(steps: readonly SubagentStep[]): StepGroup[] {
  const groups: StepGroup[] = []
  for (const step of steps) {
    if (step.type === "subagentText") {
      if (step.text.trim()) groups.push(step)
      continue
    }
    const type = step.tool.kind === "agent" ? "subagents" : "tools"
    const last = groups.at(-1)
    if (last?.type === type) last.parts.push(step)
    else groups.push({ type, id: step.id, parts: [step] })
  }
  return groups
}
