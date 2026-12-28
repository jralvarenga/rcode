import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { Check, Copy, CopyPlus, Ellipsis } from "lucide-react"

import { ThemePreview } from "@/components/settings/appearance/theme-preview"
import type { ColorTheme } from "@/lib/appearance/themes"

interface Props {
  theme: ColorTheme
  isSelected: boolean
  onSelect: () => void
  onDuplicate: () => void
  onExport: () => void
}

/**
 * One theme to pick: its light and dark halves side by side, its name, and a
 * menu to copy it into a theme of your own or as JSON.
 */
export function ThemeCard({
  theme,
  isSelected,
  onSelect,
  onDuplicate,
  onExport,
}: Props) {
  return (
    <li className="group/theme relative flex flex-col gap-2">
      <button
        aria-label={`${theme.name}${theme.isBuiltIn ? "" : ", made by you"}`}
        aria-pressed={isSelected}
        className={cn(
          "flex h-20 overflow-hidden rounded-xl border transition-shadow outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          isSelected && "ring-2 ring-primary"
        )}
        onClick={onSelect}
        type="button"
      >
        <ThemePreview mode="light" palette={theme.light} />
        <ThemePreview mode="dark" palette={theme.dark} />
      </button>
      <div className="flex min-w-0 items-center gap-1">
        {isSelected ? (
          <Check aria-hidden="true" className="size-3.5 shrink-0" />
        ) : null}
        <span className="truncate" title={theme.name}>
          {theme.name}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`More for ${theme.name}`}
                className="ml-auto text-muted-foreground opacity-0 group-focus-within/theme:opacity-100 group-hover/theme:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
                size="icon-xs"
                variant="ghost"
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onDuplicate}>
              <CopyPlus />
              Make a copy to edit
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onExport}>
              <Copy />
              Copy as JSON
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}
