import { cn } from "@repo/ui/lib/utils"

import { BranchPicker } from "@/components/chat/branch-picker"
import { WorkspacePicker } from "@/components/chat/workspace-picker"
import { useBranches } from "@/hooks/chat/use-branches"
import { usePreferences } from "@/lib/chat/preferences"

interface Props {
  triggerClassName: string
  /** Fades out in place, below a composer that has left for the bottom. */
  hidden: boolean
  onError: (message: string) => void
}

/** Chooses where a new chat works: its folder, and that folder's branch. */
export function ChatContext({ triggerClassName, hidden, onError }: Props) {
  const { folder, folders, chooseFolder } = usePreferences()
  const { branches, change } = useBranches(folder)

  /** Switches the real branch. Git's reason shows when it refuses. */
  function changeBranch(name: string, create: boolean): void {
    if (!create && name === branches.data?.current) return
    onError("")
    change.mutate(
      { name, create },
      {
        onError: (error) =>
          onError(error instanceof Error ? error.message : String(error)),
      }
    )
  }

  const pendingName = change.isPending ? change.variables.name : undefined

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
          value={pendingName ?? branches.data.current ?? "No branch"}
        />
      )}
    </div>
  )
}
