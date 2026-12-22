import { Button } from "@repo/ui/components/button"
import { FileText, Sparkles } from "lucide-react"

import { ModelPicker } from "@/components/chat/model-picker"
import type { AgentModels } from "@/hooks/agents/use-agent-models"
import { projectPath } from "@/lib/projects/projects"
import type { ChatModel } from "@/models/chat"
import type { Project } from "@/models/project"

interface Props {
  project: Project
  /** Files that could describe the project already. */
  candidates: readonly string[]
  agents: AgentModels[]
  model: ChatModel | undefined
  effort: string | undefined
  onModelChange: (model: ChatModel) => void
  onEffortChange: (effort: string) => void
  onWrite: () => void
  onEdit: () => void
  /** Called when editing is likely, to load the editor ahead. */
  onPrepareEdit: () => void
  onChoose: (path: string) => void
}

/** Offers to write a project's first description. */
export function DescriptionEmpty({
  project,
  candidates,
  agents,
  model,
  effort,
  onModelChange,
  onEffortChange,
  onWrite,
  onEdit,
  onPrepareEdit,
  onChoose,
}: Props) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-1">
        <Button disabled={!model} onClick={onWrite}>
          <Sparkles />
          Generate
        </Button>
        <Button onClick={onEdit} onPointerEnter={onPrepareEdit} variant="ghost">
          Write
        </Button>
        <div className="ml-auto flex min-w-0">
          <ModelPicker
            agents={agents}
            effort={effort}
            model={model}
            onEffortChange={onEffortChange}
            onModelChange={onModelChange}
          />
        </div>
      </div>
      {candidates.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {candidates.map((path) => (
            <Button
              className="max-w-full font-normal"
              key={path}
              onClick={() => onChoose(path)}
              size="xs"
              title={path}
              variant="secondary"
            >
              <FileText className="text-muted-foreground" />
              <span className="truncate">Use {projectPath(project, path)}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}
