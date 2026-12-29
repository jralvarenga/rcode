import { Button } from "@repo/ui/components/button"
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

/** The project's branch prefix. Left empty, its branches have none. */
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
  const [text, setText] = useState(value ?? inherited)
  const [savedFor, setSavedFor] = useState({ projectId, value, inherited })
  // Another computer or a reset can change it while it's shown.
  if (
    savedFor.projectId !== projectId ||
    savedFor.value !== value ||
    savedFor.inherited !== inherited
  ) {
    setSavedFor({ projectId, value, inherited })
    setText(value ?? inherited)
  }
  const trimmed = text.trim()
  const isValid = branchPrefixSchema.safeParse(trimmed).success
  const example = branchName("Fix login", trimmed)

  /** Keeps a prefix git takes, or none. What it inherits isn't a choice. */
  function save(): void {
    if (!isValid) return
    if (trimmed !== (value ?? inherited)) onChange(trimmed)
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
          placeholder="No prefix"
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
            {value !== undefined && (
              <>
                {" "}
                <Button
                  className="h-auto p-0 text-xs"
                  disabled={disabled}
                  onClick={() => onChange(undefined)}
                  variant="link"
                >
                  Inherit
                </Button>
              </>
            )}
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
