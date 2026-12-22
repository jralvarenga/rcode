import { Button } from "@repo/ui/components/button"
import { Folder, Plus, X } from "lucide-react"

import { folderName, relativePath } from "@/lib/chat/workspaces"

interface Props {
  folders: readonly string[]
  onAdd: () => void
  onRemove: (folder: string) => void
}

/** The folders of a project. New chats start in the first one. */
export function FolderList({ folders, onAdd, onRemove }: Props) {
  return (
    <div className="overflow-hidden rounded-xl border bg-muted/30">
      {folders.length > 0 && (
        <ul
          aria-label="Folders"
          className="max-h-37 scroll-fade divide-y overflow-y-auto border-b"
        >
          {folders.map((folder, index) => (
            <li className="flex h-12 items-center gap-3 pr-2 pl-3" key={folder}>
              <Folder
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate leading-5">{folderName(folder)}</span>
                <span
                  className="truncate text-xs text-muted-foreground"
                  title={folder}
                >
                  {relativePath(folder, undefined)}
                </span>
              </span>
              {folders.length > 1 && index === 0 && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  New chats start here
                </span>
              )}
              <Button
                aria-label={`Remove ${folderName(folder)}`}
                className="text-muted-foreground"
                onClick={() => onRemove(folder)}
                size="icon-xs"
                title="Remove from the project"
                variant="ghost"
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        className="h-10 w-full justify-start gap-3 rounded-none px-3 font-normal text-muted-foreground focus-visible:ring-inset"
        onClick={onAdd}
        variant="ghost"
      >
        <Plus />
        {folders.length ? "Add another folder…" : "Choose folders…"}
      </Button>
    </div>
  )
}
