import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"
import { RotateCcw } from "lucide-react"

import { accessLevels } from "@/components/chat/access-picker"
import {
  type Choice,
  ChoiceSetting,
} from "@/components/projects/settings/choice-setting"
import { ModelSetting } from "@/components/projects/settings/model-setting"
import { PrefixSetting } from "@/components/projects/settings/prefix-setting"
import { useProjectSettings } from "@/hooks/projects/use-project-settings"
import {
  resetProjectSettings,
  setProjectSetting,
} from "@/lib/projects/edit-settings"
import type { ResolvedSettings } from "@/lib/projects/settings"
import type { Project } from "@/models/project"
import type {
  ProjectSettings as Overrides,
  ProjectSettingKey,
} from "@/models/project-settings"

const onOff: Choice[] = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
]

const NEVER = "never"
const settleDays: Choice[] = [
  ...[1, 3, 7, 14, 30, 90].map((days) => ({
    value: String(days),
    label: days === 1 ? "1 day" : `${days} days`,
  })),
  { value: NEVER, label: "Never" },
]

/** How each setting that is a list of choices is written and read. */
const choiceSettings = [
  {
    key: "access",
    title: "Access for new chats",
    note: "It stays on this computer.",
    choices: (["ask", "edits", "full"] as const).map((value) => ({
      value,
      label: accessLevels[value].label,
    })),
    write: (value: string) => value,
    read: (value: ResolvedSettings["access"]) => value,
  },
  {
    key: "newChatsIn",
    title: "New chats start in",
    choices: [
      { value: "checkout", label: "Main checkout" },
      { value: "worktree", label: "New worktree" },
    ],
    write: (value: string) => value,
    read: (value: ResolvedSettings["newChatsIn"]) => value,
  },
  {
    key: "worktreesFromRemote",
    title: "Start worktrees from the latest remote",
    choices: onOff,
    write: (value: string) => value === "on",
    read: (value: boolean) => (value ? "on" : "off"),
  },
  {
    key: "followUps",
    title: "Messages while the agent works",
    choices: [
      { value: "steer", label: "Steer it" },
      { value: "queue", label: "Wait for it" },
    ],
    write: (value: string) => value,
    read: (value: ResolvedSettings["followUps"]) => value,
  },
  {
    key: "settleAfterDays",
    title: "Settle quiet chats after",
    choices: settleDays,
    write: (value: string) => (value === NEVER ? null : Number(value)),
    read: (value: number | null) => (value === null ? NEVER : String(value)),
  },
  {
    key: "settleOnMerge",
    title: "Settle when its pull requests are merged",
    choices: onOff,
    write: (value: string) => value === "on",
    read: (value: boolean) => (value ? "on" : "off"),
  },
  {
    key: "resolveConflicts",
    title: "Ask the agent to resolve merge conflicts",
    choices: onOff,
    write: (value: string) => value === "on",
    read: (value: boolean) => (value ? "on" : "off"),
  },
] as const satisfies readonly {
  key: ProjectSettingKey
  title: string
  note?: string
  choices: readonly Choice[]
  write: (value: string) => unknown
  read: (value: never) => string
}[]

interface Props {
  project: Project
}

/**
 * What this project changes of this computer's settings (FR-PR-6). Each one
 * says where its value comes from, and can go back to inheriting.
 */
export function ProjectSettings({ project }: Props) {
  const { sources, inherited } = useProjectSettings(project.folders[0])
  const own = project.settings ?? {}
  const change = useMutation({
    mutationFn: setProjectSetting,
    meta: { errorTitle: "Couldn’t save the setting" },
  })
  const reset = useMutation({
    mutationFn: resetProjectSettings,
    meta: { errorTitle: "Couldn’t reset the settings" },
  })
  const hasOwn = Object.values(own).some((value) => value !== undefined)
  const isBusy = change.isPending || reset.isPending

  return (
    <section className="flex flex-col gap-2" id="settings">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm text-muted-foreground">Settings</h2>
        {hasOwn && (
          <Button
            disabled={isBusy}
            onClick={() => reset.mutate(project.id)}
            size="sm"
            variant="ghost"
          >
            <RotateCcw />
            Inherit all
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Anything this project doesn’t set comes from this computer’s settings,
        then the project’s rcode.json, then rcode’s defaults.
      </p>
      <div className="flex flex-col divide-y rounded-xl border px-4">
        <ModelSetting
          disabled={isBusy}
          inherited={inherited.values.newChatDefault}
          inheritedSource={inherited.sources.newChatDefault}
          onChange={(value) =>
            change.mutate({
              projectId: project.id,
              key: "newChatDefault",
              value,
            })
          }
          value={own.newChatDefault}
        />
        {choiceSettings.map((setting) => {
          const ownValue = own[setting.key]
          return (
            <ChoiceSetting
              choices={setting.choices}
              disabled={isBusy}
              inherited={{
                value: setting.read(inherited.values[setting.key] as never),
                source: inherited.sources[setting.key],
              }}
              key={setting.key}
              note={"note" in setting ? setting.note : undefined}
              onChange={(next) =>
                change.mutate({
                  projectId: project.id,
                  key: setting.key,
                  value:
                    next === undefined
                      ? undefined
                      : (setting.write(next) as Overrides[ProjectSettingKey]),
                })
              }
              title={setting.title}
              value={
                ownValue === undefined
                  ? undefined
                  : setting.read(ownValue as never)
              }
            />
          )
        })}
        <PrefixSetting
          disabled={isBusy}
          inherited={inherited.values.worktreeBranchPrefix}
          inheritedSource={inherited.sources.worktreeBranchPrefix}
          onChange={(value) =>
            change.mutate({
              projectId: project.id,
              key: "worktreeBranchPrefix",
              value,
            })
          }
          projectId={project.id}
          source={sources.worktreeBranchPrefix}
          value={own.worktreeBranchPrefix}
        />
      </div>
    </section>
  )
}
