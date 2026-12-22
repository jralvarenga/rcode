import { Button } from "@repo/ui/components/button"

import { ModelPicker } from "@/components/chat/model-picker"
import {
  findAvailableModel,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"

/** Sets the starting model and reasoning effort for new chats. */
export function ModelsPage() {
  const agents = useAgentModels()
  const choice = usePreferences((state) => state.newChatDefault)
  const setDefault = usePreferences((state) => state.setNewChatDefault)
  const available = choice && findAvailableModel(agents, choice.model)
  const model = available ?? choice?.model
  const effort = model && resolveEffort(model, choice?.effort)

  return (
    <section className="flex max-w-xl flex-col items-start gap-3">
      <h3 className="text-base font-medium">New chat default</h3>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        <ModelPicker
          agents={agents}
          effort={effort}
          model={model}
          onEffortChange={(next) => {
            if (model) setDefault({ model, effort: next })
          }}
          onModelChange={(next) =>
            setDefault({
              model: next,
              effort: next.id === model?.id ? effort : undefined,
            })
          }
        />
        {choice && (
          <Button
            onClick={() => setDefault(undefined)}
            size="sm"
            variant="outline"
          >
            Use last model
          </Button>
        )}
      </div>
      {!choice && (
        <p className="text-sm text-muted-foreground">
          New chats use your last-used model and reasoning effort.
        </p>
      )}
      {choice && !available && (
        <p className="text-sm text-muted-foreground">
          This model is unavailable. New chats will use an available model.
        </p>
      )}
    </section>
  )
}
