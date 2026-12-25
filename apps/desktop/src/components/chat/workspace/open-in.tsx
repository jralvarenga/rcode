import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { ChevronDown } from "lucide-react"

import { EditorIcon } from "@/components/editor-icon"
import { useFolderApps } from "@/hooks/chat/use-folder-apps"
import { usePreferences } from "@/lib/chat/preferences"
import { openFolder } from "@/lib/open-folder"

interface Props {
  folder: string
}

/** Opens the folder in the default app. Its menu changes which one that is. */
export function OpenIn({ folder }: Props) {
  const { apps, app, isLoading } = useFolderApps()
  const setEditor = usePreferences((state) => state.setEditor)

  return (
    <div className="flex">
      <Button
        className="min-w-0 flex-1 justify-start gap-2 px-2 text-left font-normal"
        disabled={isLoading || !app}
        onClick={() => app && openFolder(folder, app.id)}
        size="sm"
        variant="ghost"
      >
        <EditorIcon app={isLoading ? undefined : app?.id} />
        <span className="truncate">
          {isLoading ? "Open in…" : `Open in ${app?.name}`}
        </span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label="Choose where to open"
              className="text-muted-foreground"
              disabled={isLoading}
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <ChevronDown aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuRadioGroup onValueChange={setEditor} value={app?.id}>
            {apps.map(({ id, name }) => (
              <DropdownMenuRadioItem closeOnSelect key={id} value={id}>
                <EditorIcon app={id} /> {name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
