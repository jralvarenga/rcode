import { cn } from "@repo/ui/lib/utils"

import { BranchPicker } from "@/components/chat/branch-picker"
import { WorkspacePicker } from "@/components/chat/workspace-picker"
import { useBranches } from "@/hooks/chat/use-branches"
import { usePreferences } from "@/lib/chat/preferences"

/** Tauri rejects with plain text. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface Props {
  triggerClassName: string
  /** Fades out in place, below a composer that has left for the bottom. */
  hidden: boolean
  onError: (message: string) => void
}

/** Chooses where a new chat works: its folder, and that folder's branch. */
export function ChatContext({ triggerClassName, hidden, onError }: Props) {
  const { folder, folders, chooseFolder } = usePreferences()
  const { branches, change } = useBranches(folder, !hidden)

  const pendingName =
    change.isPending && change.variables.folder === folder
      ? change.variables.name
      : undefined
  const shownName = pendingName ?? branches.data?.current

  /** Switches the real branch. Git's reason shows when it refuses. */
  function changeBranch(name: string, create: boolean): void {
    if (!folder || (!create && name === shownName)) return
    onError("")
    change.mutate(
      { folder, name, create },
      {
        onError: (error) => onError(describe(error)),
      }
    )
  }

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-0.5 transition-[opacity,visibility] duration-150 motion-reduce:transition-none",
        hidden && "invisible opacity-0"
      )}
      inert={hidden}
    >
      <WorkspacePicker
        folders={folders}
        onChange={(next) => {
          onError("")
          chooseFolder(next)
        }}
        triggerClassName={triggerClassName}
        value={folder}
      />
      {folder && branches.data && (
        <BranchPicker
          branches={branches.data.names}
          onChange={(name) => changeBranch(name, false)}
          onCreate={(name) => changeBranch(name, true)}
          triggerClassName={triggerClassName}
          value={shownName ?? "No branch"}
        />
      )}
      {folder && branches.error && !branches.data && (
        <p
          className="min-w-0 truncate px-2 text-sm text-muted-foreground"
          role="status"
          title={describe(branches.error)}
        >
          {describe(branches.error)}
        </p>
      )}
    </div>
  )
}
