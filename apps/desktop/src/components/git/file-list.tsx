import { Checkbox } from "@repo/ui/components/checkbox"
import { cn } from "@repo/ui/lib/utils"
import { useId } from "react"

import { SideGroup } from "@/components/git/side-group"
import { describeFileStatus } from "@/lib/git/actions"
import { splitPath } from "@/lib/git/message"
import type { ChangedFile, FileStatus } from "@/models/git"

const colors: Record<FileStatus, string> = {
  added: "text-success",
  untracked: "text-success",
  copied: "text-success",
  modified: "text-warning",
  renamed: "text-warning",
  typeChanged: "text-warning",
  deleted: "text-destructive",
  conflicted: "text-destructive",
}

interface Props {
  files: readonly ChangedFile[]
  excluded: ReadonlySet<string>
  /** Why every file goes in, when git doesn't let any stay out. */
  lockedReason?: string
  onChange: (excluded: ReadonlySet<string>) => void
}

/** The changed files, with a check on the ones that go in the commit. */
export function FileList({ files, excluded, lockedReason, onChange }: Props) {
  const id = useId()
  const isLocked = lockedReason !== undefined
  const count = isLocked
    ? files.length
    : files.filter(({ path }) => !excluded.has(path)).length
  const isAll = count === files.length

  function toggle(path: string, isChosen: boolean): void {
    const next = new Set(excluded)
    if (isChosen) next.delete(path)
    else next.add(path)
    onChange(next)
  }

  return (
    <SideGroup
      className="min-h-0 flex-1"
      end={
        <label className="flex items-center gap-2" htmlFor={`${id}-all`}>
          <span className="font-mono text-xs tabular-nums">
            {count}/{files.length}
          </span>
          <Checkbox
            aria-label="All files"
            checked={isAll ? true : count > 0 ? "indeterminate" : false}
            disabled={isLocked}
            id={`${id}-all`}
            onCheckedChange={(isChecked) =>
              onChange(
                isChecked === true
                  ? new Set()
                  : new Set(files.map(({ path }) => path))
              )
            }
          />
        </label>
      }
      title="Files"
    >
      <ul className="-mx-2 min-h-0 scroll-fade overflow-y-auto md:flex-1">
        {files.map((file, index) => {
          const { letter, label } = describeFileStatus(file.status)
          const { folder, name } = splitPath(file.path)
          const isChosen = isLocked || !excluded.has(file.path)
          return (
            <li key={file.path}>
              <label
                className="flex h-8 min-w-0 items-center gap-2 rounded-md px-2 hover:bg-foreground/5"
                htmlFor={`${id}-${index}`}
                title={
                  file.previousPath
                    ? `${file.previousPath} → ${file.path}`
                    : file.path
                }
              >
                <span
                  className={cn(
                    "w-3 shrink-0 text-center font-mono text-xs",
                    colors[file.status]
                  )}
                  title={label}
                >
                  {letter}
                  <span className="sr-only"> {label}</span>
                </span>
                <span
                  className={cn(
                    "flex min-w-0 flex-1 items-baseline gap-1.5 transition-opacity",
                    !isChosen && "opacity-50"
                  )}
                >
                  <span className="max-w-full shrink-0 truncate">{name}</span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {folder.replace(/\/$/, "")}
                  </span>
                </span>
                <Checkbox
                  aria-label={file.path}
                  checked={isChosen}
                  disabled={isLocked}
                  id={`${id}-${index}`}
                  onCheckedChange={(next) => toggle(file.path, next === true)}
                />
              </label>
            </li>
          )
        })}
      </ul>
      {lockedReason && (
        <p className="text-xs text-muted-foreground">{lockedReason}</p>
      )}
    </SideGroup>
  )
}
