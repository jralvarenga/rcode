import type { CSSProperties } from "react"

import { deriveTokens, type Mode, type Palette } from "@/lib/appearance/themes"

interface Props {
  palette: Palette
  mode: Mode
}

/**
 * A tiny window in a theme's colors: the sidebar, two lines of text and the
 * accent. Its colors are the theme's own, which is what it shows.
 */
export function ThemePreview({ palette, mode }: Props) {
  const tokens = deriveTokens(palette, mode, false)
  const color = (token: keyof typeof tokens): CSSProperties => ({
    backgroundColor: tokens[token],
  })
  return (
    <div className="flex h-full flex-1" style={color("background")}>
      <div className="flex w-1/3 flex-col gap-1 p-1.5" style={color("sidebar")}>
        <span
          className="h-1 w-3/4 rounded-full"
          style={color("muted-foreground")}
        />
        <span
          className="h-1 w-1/2 rounded-full"
          style={color("muted-foreground")}
        />
      </div>
      <div className="flex flex-1 flex-col gap-1 p-1.5">
        <span className="h-1 w-4/5 rounded-full" style={color("foreground")} />
        <span
          className="h-1 w-3/5 rounded-full"
          style={color("muted-foreground")}
        />
        <span
          className="mt-auto h-2 w-1/2 rounded-sm"
          style={color("primary")}
        />
      </div>
    </div>
  )
}
