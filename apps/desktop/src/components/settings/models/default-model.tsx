import { Button } from "@repo/ui/components/button"
import { Separator } from "@repo/ui/components/separator"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { cn } from "@repo/ui/lib/utils"
import { CircleAlert } from "lucide-react"
import { useId } from "react"

import { accessLevels, accessOrder } from "@/components/chat/access-picker"
import { ModelPicker } from "@/components/chat/model-picker"
import type { AgentModels } from "@/hooks/agents/use-agent-models"
import type { Access, ChatModel } from "@/models/chat"

interface Props {
  agents: AgentModels[]
  /** The model new chats start with: the default, or else the last used. */
  model: ChatModel | undefined
  effort: string | undefined
  /** Whether a default is set, rather than following the last message. */
  isSet: boolean
  /** Whether the default's provider no longer offers it. */
  isUnavailable: boolean
  /** What agents may do without asking, in new chats. */
  access: Access
  onChange: (model: ChatModel, effort: string | undefined) => void
  onAccessChange: (access: Access) => void
  onUseLast: () => void
}

/**
 * What new chats start with: the model and its reasoning, which follow the
 * last message until one is chosen here, and what agents may do unasked.
 */
export function DefaultModel({
  agents,
  model,
  effort,
  isSet,
  isUnavailable,
  access,
  onChange,
  onAccessChange,
  onUseLast,
}: Props) {
  const id = useId()

  return (
    <div className="flex flex-col rounded-xl border px-4">
      <div className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium" id={`${id}-model`}>
            Model
          </p>
          {isUnavailable ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
              Unavailable now, so new chats use another model.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {isSet
                ? "Every new chat starts with it."
                : "Follows your last message until you choose one."}
            </p>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {isSet ? (
            <Button onClick={onUseLast} size="sm" variant="ghost">
              Use last model
            </Button>
          ) : null}
          <div className="min-w-0 rounded-lg border">
            <ModelPicker
              agents={agents}
              effort={effort}
              model={model}
              onEffortChange={(next) => {
                if (model) onChange(model, next)
              }}
              onModelChange={(next) =>
                onChange(next, next.id === model?.id ? effort : undefined)
              }
            />
          </div>
        </div>
      </div>
      <Separator />
      <div className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium" id={`${id}-access`}>
            Permissions
          </p>
          <p className="text-sm text-muted-foreground">
            {accessLevels[access].note}
          </p>
        </div>
        <ToggleGroup
          aria-labelledby={`${id}-access`}
          className="rounded-lg bg-muted/50 p-1"
          deselectable={false}
          onValueChange={([value]) => {
            const level = accessOrder.find((level) => level === value)
            if (level) onAccessChange(level)
          }}
          size="sm"
          spacing={1}
          value={[access]}
        >
          {accessOrder.map((level) => {
            const { icon: Icon, label } = accessLevels[level]
            return (
              <ToggleGroupItem
                className={cn(
                  "font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground",
                  level === "full" && "aria-pressed:text-warning"
                )}
                key={level}
                value={level}
              >
                <Icon aria-hidden="true" className="size-3.5" />
                {label}
              </ToggleGroupItem>
            )
          })}
        </ToggleGroup>
      </div>
    </div>
  )
}
