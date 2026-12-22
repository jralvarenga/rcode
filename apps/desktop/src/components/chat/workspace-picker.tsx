import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Box, ChevronDown, FolderOpen, MessageCircle } from "lucide-react"

import { folderName, pickFolder, relativePath } from "@/lib/chat/workspaces"

const NO_FOLDER = ""

interface Props {
  folders: readonly string[]
  value: string | undefined
  triggerClassName?: string
  onChange: (folder: string | undefined) => void
}

/** Chooses the folder the agent works in, or none for a quick chat. */
export function WorkspacePicker({
  folders,
  value,
  triggerClassName,
  onChange,
}: Props) {
  const Icon = value ? Box : MessageCircle
  const name = value ? folderName(value) : "No project"

  /** Opens the system's folder dialog and keeps the choice if it's closed. */
  async function openFolder(): Promise<void> {
    const folder = await pickFolder()
    if (folder) onChange(folder)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Project: ${name}`}
        render={
          <Button className={triggerClassName} size="sm" variant="ghost" />
        }
      >
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{name}</span>
        <ChevronDown className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(20rem,var(--available-height))] w-72"
      >
        <DropdownMenuRadioGroup
          onValueChange={(folder) => onChange(folder || undefined)}
          value={value ?? NO_FOLDER}
        >
          {folders.map((folder) => (
            <DropdownMenuRadioItem closeOnSelect key={folder} value={folder}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{folderName(folder)}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {relativePath(folder, undefined)}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem closeOnSelect value={NO_FOLDER}>
            No project
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void openFolder()}>
          <FolderOpen />
          Open folder…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
