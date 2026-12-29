import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"

import { kindNames, type PaletteTab, paletteTabs } from "@/lib/palette/items"

interface Props {
  tab: PaletteTab
  onTabChange: (tab: PaletteTab) => void
}

/** What the palette searches. The field keeps the focus, whichever is chosen. */
export function PaletteTabs({ tab, onTabChange }: Props) {
  return (
    <ToggleGroup
      aria-label="What to search"
      className="no-scrollbar w-full shrink-0 overflow-x-auto scroll-fade-x px-3 pb-2"
      deselectable={false}
      onMouseDown={(event) => event.preventDefault()}
      onValueChange={([value]) => {
        const next = paletteTabs.find((tab) => tab === value)
        if (next) onTabChange(next)
      }}
      size="sm"
      spacing={0.5}
      value={[tab]}
    >
      {paletteTabs.map((id) => (
        <ToggleGroupItem
          className="h-7 shrink-0 rounded-lg! px-2.5 font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
          key={id}
          value={id}
        >
          {id === "all" ? "All" : kindNames[id]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
