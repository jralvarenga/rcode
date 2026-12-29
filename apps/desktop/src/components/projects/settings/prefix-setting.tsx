import { Input } from "@repo/ui/components/input"
import { useId, useState } from "react"

import { SettingRow } from "@/components/settings/worktrees/setting-row"
import { sourceNames } from "@/lib/projects/setting-sources"
import { branchName } from "@/lib/worktrees/branch-name"
import {
  branchPrefixSchema,
  type SettingSource,
} from "@/models/project-settings"

interface Props {
  projectId: string
  /** The project's own prefix, or `undefined` while it inherits. */
  value: string | undefined
  inherited: string
  inheritedSource: SettingSource
  /** Where the prefix in use comes from. */
  source: SettingSource
  onChange: (value: string | undefined) => void
  disabled?: boolean
}

/** The project's branch prefix. Left empty, it inherits. */
export function PrefixSetting({
  projectId,
  value,
  inherited,
  inheritedSource,
  source,
  onChange,
  disabled = false,
}: Props) {
  const id = useId()
  const [text, setText] = useState(value ?? "")
  const [savedFor, setSavedFor] = useState({ projectId, value })
  // Another computer or a reset can change it while it's shown.
  if (savedFor.projectId !== projectId || savedFor.value !== value) {
    setSavedFor({ projectId, value })
    setText(value ?? "")
  }
  const trimmed = text.trim()
  const isValid = !trimmed || branchPrefixSchema.safeParse(trimmed).success
  const example = branchName("Fix login", trimmed || inherited)

  /** Keeps a prefix git takes, or goes back to inheriting when it's empty. */
  function save(): void {
    if (!isValid) return
    const next = trimmed || undefined
    if (next !== value) onChange(next)
  }

  return (
    <SettingRow
      control={
        <Input
          aria-describedby={`${id}-detail`}
          aria-invalid={!isValid}
          autoComplete="off"
          className="w-52 font-mono"
          disabled={disabled}
          id={id}
          onBlur={save}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") save()
          }}
          placeholder={inherited}
          spellCheck={false}
          value={text}
        />
      }
      detail={
        isValid ? (
          <>
            {source === "project"
              ? "Set for this project. "
              : `${sourceNames[inheritedSource]}. `}
            <span className="font-mono text-xs wrap-anywhere">{example}</span>
          </>
        ) : (
          "Git doesn’t accept branches that start like this."
        )
      }
      detailId={`${id}-detail`}
      isInvalid={!isValid}
      title={<label htmlFor={id}>Branch prefix</label>}
    />
  )
}
