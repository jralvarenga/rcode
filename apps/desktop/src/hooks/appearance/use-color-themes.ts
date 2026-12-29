import { useMemo, useSyncExternalStore } from "react"

import {
  findTheme,
  listCustomThemes,
  loadColorTheme,
  loadThemes,
  onAppearanceChange,
} from "@/lib/appearance/store"
import { builtInThemes, type ColorTheme } from "@/lib/appearance/themes"

type ColorThemes = {
  /** rcode's themes, then the ones made. */
  themes: ColorTheme[]
  /** The theme shown, rcode's own when the one chosen isn't here. */
  selected: ColorTheme
}

/** The color themes there are, and the one chosen. */
export function useColorThemes(): ColorThemes {
  const saved = useSyncExternalStore(onAppearanceChange, loadThemes)
  const id = useSyncExternalStore(onAppearanceChange, loadColorTheme)
  return useMemo(() => {
    const themes = [...builtInThemes, ...listCustomThemes(saved)]
    const selected = findTheme(id, saved) ?? builtInThemes[0]
    if (!selected) throw new Error("rcode's own theme is missing")
    return { themes, selected }
  }, [saved, id])
}
