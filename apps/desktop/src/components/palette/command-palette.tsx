import { CommandDialog } from "@repo/ui/components/command"

import { PaletteSearch } from "@/components/palette/palette-search"
import { usePaletteShortcut } from "@/hooks/palette/use-palette-shortcut"
import { closePalette, usePalette } from "@/lib/palette/store"

/** The command palette (⌘K), over any page. */
export function CommandPalette() {
  usePaletteShortcut()
  const { isOpen, visit } = usePalette()
  return (
    <CommandDialog
      // The preview hangs beside it, so what it holds draws the surface.
      className="top-[14vh] block max-w-160 overflow-visible bg-transparent ring-0 sm:max-w-160"
      description="Search your chats, what was said in them, projects, pull requests, issues and commands."
      onOpenChange={(open) => {
        if (!open) closePalette()
      }}
      open={isOpen}
      title="Search"
    >
      <PaletteSearch key={visit} />
    </CommandDialog>
  )
}
