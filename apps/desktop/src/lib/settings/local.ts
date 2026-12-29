import {
  loadColorTheme,
  loadThemes,
  onAppearanceChange,
  saveColorTheme,
  saveThemes,
} from "@/lib/appearance/store"
import { usePreferences } from "@/lib/chat/preferences"
import { isSameSetting, parseSettings } from "@/lib/settings/merge"
import {
  loadShortcuts,
  onShortcutsChange,
  saveShortcuts,
} from "@/lib/shortcuts/store"
import { loadTheme, onThemeChange, saveTheme } from "@/lib/theme"
import type { SyncedSettings } from "@/models/settings-sync"

/** Reads the settings of this computer that sync. */
export function readLocalSettings(): Partial<SyncedSettings> {
  const preferences = usePreferences.getState()
  return parseSettings({
    ...preferences,
    editor: preferences.editor ?? null,
    newChatDefault: preferences.newChatDefault ?? null,
    newChatsIn: preferences.newChatsIn ?? null,
    worktreeBranchPrefix: preferences.worktreeBranchPrefix ?? null,
    theme: loadTheme(),
    colorTheme: loadColorTheme(),
    themes: loadThemes(),
    shortcuts: loadShortcuts(),
  })
}

/** Changes the settings of this computer that are different. */
export function applyLocalSettings(next: Partial<SyncedSettings>): void {
  const current = readLocalSettings()
  const changed = Object.fromEntries(
    Object.entries(next)
      .filter(
        ([key, value]) =>
          !isSameSetting(current[key as keyof SyncedSettings], value)
      )
      // Preferences leave out what wasn't chosen, except for the settle days.
      .map(([key, value]) => [
        key,
        value === null && key !== "settleAfterDays" ? undefined : value,
      ])
  )
  const { theme, shortcuts, colorTheme, themes, ...preferences } = changed
  // The themes first, so the one chosen is there when it's chosen.
  if (next.themes && themes) saveThemes(next.themes)
  if (next.colorTheme && colorTheme) saveColorTheme(next.colorTheme)
  if (next.theme && theme) saveTheme(next.theme)
  if (next.shortcuts && shortcuts) saveShortcuts(next.shortcuts)
  if (Object.keys(preferences).length) usePreferences.setState(preferences)
}

/** Calls `onChange` after any preference changes, until it's stopped. */
export function onLocalSettings(onChange: () => void): () => void {
  const stops = [
    usePreferences.subscribe(onChange),
    onThemeChange(onChange),
    onShortcutsChange(onChange),
    onAppearanceChange(onChange),
  ]
  return () => {
    for (const stop of stops) stop()
  }
}
