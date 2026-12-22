import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { FileText, PenLine, Sparkles } from "lucide-react"

import { ModelPicker } from "@/components/chat/model-picker"
import { DescriptionSheet } from "@/components/projects/description/description-sheet"
import type { AgentModels } from "@/hooks/agents/use-agent-models"
import { projectPath } from "@/lib/projects/projects"
import type { ChatModel } from "@/models/chat"
import type { Project } from "@/models/project"

interface Props {
  project: Project
  /** Where the description will be written. */
  path: string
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

/** The widths of the blank page's lines, as in a short paragraph. */
const LINES = ["w-2/5", "w-11/12", "w-4/5", "w-3/5"]

/** Offers to write a project's first description, on its blank page. */
export function DescriptionEmpty({
  project,
  path,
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
    <DescriptionSheet
      actions={
        <ModelPicker
          agents={agents}
          effort={effort}
          model={model}
          onEffortChange={onEffortChange}
          onModelChange={onModelChange}
        />
      }
      note="Not written yet"
      path={path}
      project={project}
    >
      <div className="relative px-5 pt-2 pb-5">
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 mask-b-from-10% pt-1 pb-6"
        >
          {LINES.map((width, index) => (
            <span
              className={cn(
                "h-2 rounded-full bg-foreground/6",
                width,
                index === 0 && "mb-1 h-3"
              )}
              key={width}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!model} onClick={onWrite}>
            <Sparkles />
            Generate
          </Button>
          <Button
            onClick={onEdit}
            onFocus={onPrepareEdit}
            onPointerEnter={onPrepareEdit}
            variant="outline"
          >
            <PenLine />
            Write it
          </Button>
        </div>
      </div>
      {candidates.length > 0 && (
        <footer className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-t bg-muted/30 py-2 pr-2 pl-5">
          <span className="mr-1 text-xs text-muted-foreground">
            Or use a file
          </span>
          {candidates.map((candidate) => {
            const name = projectPath(project, candidate)
            return (
              <Button
                aria-label={`Use ${name}`}
                className="max-w-full font-mono font-normal text-muted-foreground hover:text-foreground"
                key={candidate}
                onClick={() => onChoose(candidate)}
                size="xs"
                title={candidate}
                variant="ghost"
              >
                <FileText />
                <span className="truncate">{name}</span>
              </Button>
            )
          })}
        </footer>
      )}
    </DescriptionSheet>
  )
}
