import { Button } from "@repo/ui/components/button"
import { CodeBlock, CodeBlockContent } from "@repo/ui/components/code-block"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@repo/ui/components/item"

import { IntegrationIcon } from "@/components/chat/integration-icon"
import { DiffView } from "@/components/chat/reply/diff-view"
import { ToolIcon } from "@/components/chat/tool-icon"
import { toolSubject } from "@/lib/chat/activity"
import type { Integration } from "@/lib/chat/integrations"
import { agentNames } from "@/lib/chat/options"
import type {
  AgentPermission,
  SessionAnswer,
  ToolKind,
} from "@/models/agents/session"
import type { AgentId } from "@/models/chat"

const requests: Record<ToolKind, string> = {
  command: "run a command",
  edit: "edit a file",
  read: "read a file",
  search: "search",
  web: "go online",
  agent: "start a subagent",
  other: "use a tool",
}

/** What rcode's own tools do, for the ones that ask. */
const ownRequests: Record<string, string> = {
  delegate_task: "hand a task to another agent",
  task_cancel: "stop a task it handed out",
  create_chats: "start new chats",
  send_to_chat: "send a message to another chat",
  stop_chat: "stop another chat",
  schedule_task: "schedule a task",
  run_scheduled_task: "run a scheduled task",
  delete_scheduled_task: "delete a scheduled task",
  save_workflow: "save a workflow",
  run_workflow: "run a workflow",
  cancel_workflow_run: "cancel a workflow run",
  delete_workflow: "delete a workflow",
}

/** Says what is asked. The card shows the exact call below it. */
function describe({ kind, subject }: AgentPermission): string {
  const tool = /^rcode · (\w+)/.exec(subject)?.[1]
  return (tool && ownRequests[tool]) || requests[kind]
}

interface Props {
  chatId: string
  request: AgentPermission
  /** The integration it would use, whose icon it shows. */
  integration: Integration | undefined
  agent: AgentId
  folder: string | undefined
  onAnswer: (answer: SessionAnswer) => void
}

/** Asks before the agent does something, showing exactly what it is. */
export function PermissionCard({
  integration,
  chatId,
  request,
  agent,
  folder,
  onAnswer,
}: Props) {
  const { kind, subject, reason, diffs, canAlwaysAllow } = request

  return (
    <Item
      aria-label={`${agentNames[agent]} asks to ${describe(request)}`}
      className="gap-3 rounded-2xl bg-card shadow-sm"
      role="alertdialog"
      variant="outline"
    >
      <ItemMedia className="self-start" variant="icon">
        {integration ? (
          <IntegrationIcon integration={integration} />
        ) : (
          <ToolIcon kind={kind} subject={subject} />
        )}
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>
          {agentNames[agent]} wants to {describe(request)}
        </ItemTitle>
        {reason && (
          <ItemDescription className="line-clamp-none max-h-24 scroll-fade overflow-y-auto">
            {reason}
          </ItemDescription>
        )}
      </ItemContent>
      {/* However much there is, the buttons below stay in view. */}
      <div className="flex max-h-[36svh] w-full min-w-0 scroll-fade flex-col gap-2 overflow-y-auto">
        {diffs.length > 0
          ? diffs.map((diff) => (
              <DiffView
                className="max-h-48 shrink-0"
                comments={{ chatId, place: `reply:${request.id}` }}
                diff={diff}
                folder={folder}
                key={diff.path}
              />
            ))
          : subject && (
              <CodeBlock size="sm">
                <CodeBlockContent className="max-h-40 scroll-fade" wrap>
                  {kind === "edit" || kind === "read"
                    ? toolSubject(request, folder)
                    : subject}
                </CodeBlockContent>
              </CodeBlock>
            )}
      </div>
      <ItemActions className="w-full justify-end gap-1.5">
        <Button
          onClick={() => onAnswer({ type: "deny" })}
          size="sm"
          variant="ghost"
        >
          Deny
        </Button>
        {canAlwaysAllow && (
          <Button
            onClick={() => onAnswer({ type: "alwaysAllow" })}
            size="sm"
            variant="outline"
          >
            Allow for this chat
          </Button>
        )}
        <Button onClick={() => onAnswer({ type: "allow" })} size="sm">
          Allow
        </Button>
      </ItemActions>
    </Item>
  )
}
