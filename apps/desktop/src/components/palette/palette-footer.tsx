import { Kbd } from "@repo/ui/components/kbd"

import { modifierKey } from "@/lib/platform"

const hints = [
  { keys: "↵", label: "Open" },
  { keys: `${modifierKey}↵`, label: "Open in a new tab" },
  { keys: "← →", label: "Change type" },
  { keys: ">", label: "Actions" },
  { keys: "Esc", label: "Close" },
] as const

/** The keys that work in the palette. */
export function PaletteFooter() {
  return (
    <footer className="flex h-10 shrink-0 items-center gap-4 border-t px-3.5 text-xs text-muted-foreground">
      {hints.map(({ keys, label }) => (
        <span
          className="flex items-center gap-1.5 whitespace-nowrap last:ml-auto"
          key={label}
        >
          <Kbd>{keys}</Kbd>
          {label}
        </span>
      ))}
    </footer>
  )
}
