import { memo, useMemo } from "react"

import { Branch, Twig } from "@/components/chat/reply/branch"
import { useWorkspace } from "@/contexts/chat/workspace-context"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { toolSubject, toolVerb } from "@/lib/chat/activity"
import { type SubagentStep, stepsOf, subagentTitle } from "@/lib/chat/subagents"
import type { ReplyPart, ToolPart } from "@/models/chat"

interface Props {
  parts: ToolPart[]
  /** Every part of the reply, to find what each subagent did. */
  allParts: readonly ReplyPart[]
}

/**
 * Where the agent handed work to subagents: a branch off the reply, one
 * twig each, saying what each one is doing now or what it found. A twig
 * opens that subagent in a new tab.
 */
export function SubagentBranch({ parts, allParts }: Props) {
  const count = parts.length
  const working = parts.filter(({ tool }) => tool.status === "running").length
  const what = count === 1 ? "a subagent" : `${count} subagents`
  const title = working > 0 ? `Delegating to ${what}` : `Delegated to ${what}`

  return (
    <Branch isWorking={working > 0} title={title}>
      {parts.map((part) => (
        <SubagentTwig allParts={allParts} key={part.id} part={part} />
      ))}
    </Branch>
  )
}

interface TwigProps {
  part: ToolPart
  allParts: readonly ReplyPart[]
}

const SubagentTwig = memo(function SubagentTwig({ part, allParts }: TwigProps) {
  const { tool, startedAt, endedAt } = part
  const workspace = useWorkspace()
  const chatId = workspace?.chatId
  const { openSubagent } = useTabActions()
  const steps = useMemo(() => stepsOf(allParts, part.id), [allParts, part.id])
  const elapsed = useElapsed(startedAt, endedAt)
  const isFailed = tool.status === "failed" || tool.status === "declined"

  return (
    <Twig
      agent={tool.agent}
      elapsed={elapsed}
      id={part.id}
      isDisabled={!chatId}
      line={describe(part, steps, workspace?.folder)}
      onOpen={(event) => chatId && openSubagent(chatId, part.id, event)}
      state={
        tool.status === "running" ? "running" : isFailed ? "failed" : "done"
      }
      title={subagentTitle(part)}
    />
  )
})

/**
 * What a twig says under its name: what the subagent is doing, or what it
 * found once it's done.
 */
function describe(
  { tool }: ToolPart,
  steps: readonly SubagentStep[],
  folder: string | undefined
): string {
  const firstLine = (text: string) =>
    text
      .split("\n")
      .map((line) => line.replace(/[*_`#>]/g, "").trim())
      .find(Boolean) ?? ""
  const last = steps.at(-1)
  if (tool.status !== "running") {
    const output = tool.output?.trim()
    if (output) return firstLine(output)
    const text = steps.findLast((step) => step.type === "subagentText")
    return text?.type === "subagentText" ? firstLine(text.text) : ""
  }
  if (!last) return "Starting"
  if (last.type === "subagentText") return firstLine(last.text)
  return `${toolVerb(last.tool)} ${toolSubject(last.tool, folder)}`
}
