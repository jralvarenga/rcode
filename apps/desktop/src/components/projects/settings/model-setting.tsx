import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { useId } from "react"

import { SettingRow } from "@/components/settings/worktrees/setting-row"
import {
  findAvailableModel,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { agentNames, resolveEffort } from "@/lib/chat/options"
import { sourceNames } from "@/lib/projects/setting-sources"
import type { ChatModel } from "@/models/chat"
import type { SettingSource } from "@/models/project-settings"

const INHERIT = "inherit"

type ModelChoice = { model: ChatModel; effort?: string }

interface Props {
  /** The project's own model, or `undefined` while it inherits. */
  value: ModelChoice | undefined
  /** Missing when nothing chose one: new chats take the last model used. */
  inherited: ModelChoice | undefined
  inheritedSource: SettingSource
  onChange: (value: ModelChoice | undefined) => void
  disabled?: boolean
}

/** The model and effort the project's new chats start with. */
export function ModelSetting({
  value,
  inherited,
  inheritedSource,
  onChange,
  disabled = false,
}: Props) {
  const id = useId()
  const agents = useAgentModels()
  const ready = agents.filter(({ models }) => models.length > 0)
  const listed = ready.flatMap(({ models }) => models)
  // The one chosen stays shown while its provider loads or is signed out.
  const chosen =
    value && (findAvailableModel(agents, value.model) ?? value.model)
  const isListed = !chosen || listed.some(({ id }) => id === chosen.id)
  const inheritLabel = `Inherit · ${inherited ? describe(inherited) : "Last used"}`
  const items = [
    { value: INHERIT, label: inheritLabel },
    ...listed.map((model) => ({ value: model.id, label: model.name })),
    ...(chosen && !isListed ? [{ value: chosen.id, label: chosen.name }] : []),
  ]
  const efforts = chosen?.efforts ?? []
  const effort = chosen && resolveEffort(chosen, value?.effort)
  const detail =
    value === undefined
      ? `${sourceNames[inheritedSource]}.`
      : `Set for this project. Without it: ${inherited ? describe(inherited) : "the last model used"}.`

  /** Keeps a model the CLIs list, with its default effort. */
  function chooseModel(next: string | null): void {
    if (next === INHERIT || next === null) {
      onChange(undefined)
      return
    }
    const model = listed.find(({ id }) => id === next)
    if (model) onChange({ model })
  }

  return (
    <SettingRow
      control={
        <div className="flex flex-wrap justify-end gap-2">
          <Select
            disabled={disabled}
            items={items}
            onValueChange={chooseModel}
            value={chosen?.id ?? INHERIT}
          >
            <SelectTrigger
              aria-describedby={`${id}-detail`}
              className="w-52"
              id={id}
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectItem value={INHERIT}>{inheritLabel}</SelectItem>
              {chosen && !isListed && (
                <SelectItem value={chosen.id}>{chosen.name}</SelectItem>
              )}
              {ready.map((agent) => (
                <SelectGroup key={agent.id}>
                  <SelectSeparator />
                  <SelectLabel>{agentNames[agent.id]}</SelectLabel>
                  {agent.models.map((model) => (
                    <SelectItem key={model.id} value={model.id}>
                      {model.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          {chosen && efforts.length > 1 && (
            <Select
              disabled={disabled}
              items={efforts.map(({ id, label }) => ({ value: id, label }))}
              onValueChange={(next) => {
                if (next) onChange({ model: chosen, effort: next })
              }}
              value={effort ?? null}
            >
              <SelectTrigger
                aria-label="Reasoning effort"
                className="w-32"
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                {efforts.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      }
      detail={detail}
      detailId={`${id}-detail`}
      title={<label htmlFor={id}>New chats start with</label>}
    />
  )
}

function describe({ model, effort }: ModelChoice): string {
  const level = model.efforts.find(
    ({ id }) => id === resolveEffort(model, effort)
  )
  return level && model.efforts.length > 1
    ? `${model.name}, ${level.label}`
    : model.name
}
