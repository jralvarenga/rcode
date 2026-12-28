import { z } from "zod"

const KEY = "theme"

export const themeSchema = z.enum(["dark", "light", "system"])
export type Theme = z.infer<typeof themeSchema>

const listeners = new Set<() => void>()

/** The theme chosen on this computer, or the system's. */
export function loadTheme(): Theme {
  return themeSchema.safeParse(localStorage.getItem(KEY)).data ?? "system"
}

/** Chooses a theme and tells everything that follows it. */
export function saveTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme)
  for (const listener of listeners) listener()
}

/** Calls `onChange` whenever the theme is chosen, until it's stopped. */
export function onThemeChange(onChange: () => void): () => void {
  function handleStorage({ key, storageArea }: StorageEvent): void {
    if (storageArea === localStorage && (key === KEY || key === null))
      onChange()
  }

  listeners.add(onChange)
  window.addEventListener("storage", handleStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener("storage", handleStorage)
  }
}
