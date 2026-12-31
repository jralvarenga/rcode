import {
  ContextMenuCheckboxItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@repo/ui/components/context-menu"
import { Cat, Palette, SunMoon } from "lucide-react"

import { useTheme } from "@/components/theme-provider"
import { useColorThemes } from "@/hooks/appearance/use-color-themes"
import { resolveMode } from "@/lib/appearance/apply"
import { MODES } from "@/lib/appearance/modes"
import { saveColorTheme } from "@/lib/appearance/store"
import { usePreferences } from "@/lib/chat/preferences"

/**
 * How rcode looks, as in Settings → Appearance. Choosing a mode or a theme
 * leaves the menu open, so several can be tried.
 */
export function AppearanceMenuItems() {
  const { theme: mode, setTheme: setMode } = useTheme()
  const { themes, selected } = useColorThemes()
  const showCat = usePreferences((state) => state.showCat)
  const setShowCat = usePreferences((state) => state.setShowCat)
  const shownMode = resolveMode(mode)
  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <SunMoon />
          Mode
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuRadioGroup
            onValueChange={(next) => {
              const chosen = MODES.find(({ value }) => value === next)
              if (chosen) setMode(chosen.value)
            }}
            value={mode}
          >
            {MODES.map(({ value, title, icon: Icon }) => (
              <ContextMenuRadioItem key={value} value={value}>
                <Icon className="text-muted-foreground" />
                {title}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Palette />
          Color theme
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="max-w-64">
          <ContextMenuRadioGroup
            onValueChange={(id) => saveColorTheme(String(id))}
            value={selected.id}
          >
            {themes.map((theme) => (
              <ContextMenuRadioItem key={theme.id} value={theme.id}>
                {/* The theme's own colors, which is what it shows. */}
                <span
                  aria-hidden="true"
                  className="flex size-4 shrink-0 items-center justify-center rounded-full border"
                  style={{ backgroundColor: theme[shownMode].background }}
                >
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: theme[shownMode].accent }}
                  />
                </span>
                <span className="truncate">{theme.name}</span>
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuCheckboxItem
        checked={showCat}
        onCheckedChange={(checked) => setShowCat(checked === true)}
      >
        <Cat className="text-muted-foreground" />
        Show the mascot
      </ContextMenuCheckboxItem>
    </>
  )
}
