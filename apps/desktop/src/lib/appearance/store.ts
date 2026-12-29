import {
  builtInThemes,
  type ColorTheme,
  type CustomTheme,
  customThemeSchema,
  DEFAULT_THEME_ID,
} from "@/lib/appearance/themes"

const THEME_KEY = "rcode-color-theme"
const THEMES_KEY = "rcode-themes"

/**
 * The themes made on any computer, by id, as saved. One this version can't
 * read, from a newer rcode or broken by hand, stays as it is and isn't listed.
 */
export type SavedThemes = Record<string, unknown>

const listeners = new Set<() => void>()
let cached: { raw: string | null; themes: SavedThemes } | undefined

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function tell(): void {
  for (const listener of listeners) listener()
}

/** The id of the theme chosen, which may be one this computer doesn't have. */
export function loadColorTheme(): string {
  return read(THEME_KEY) || DEFAULT_THEME_ID
}

/** Chooses a theme by id. */
export function saveColorTheme(id: string): void {
  localStorage.setItem(THEME_KEY, id)
  tell()
}

/** The themes made, as saved. */
export function loadThemes(): SavedThemes {
  const raw = read(THEMES_KEY)
  if (cached?.raw === raw) return cached.themes
  let themes: SavedThemes = {}
  try {
    const value: unknown = raw ? JSON.parse(raw) : {}
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      themes = value as SavedThemes
    }
  } catch {
    // Not JSON: no themes until one is made.
  }
  cached = { raw, themes }
  return themes
}

/** Saves the themes made, and tells everything that shows them. */
export function saveThemes(themes: SavedThemes): void {
  localStorage.setItem(THEMES_KEY, JSON.stringify(themes))
  tell()
}

/** Calls `onChange` whenever the theme or the themes change, until stopped. */
export function onAppearanceChange(onChange: () => void): () => void {
  function handleStorage({ key, storageArea }: StorageEvent): void {
    if (storageArea !== localStorage) return
    if (key === THEME_KEY || key === THEMES_KEY || key === null) onChange()
  }
  listeners.add(onChange)
  window.addEventListener("storage", handleStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener("storage", handleStorage)
  }
}

/** The themes made that this version can read, in the order they were made. */
export function listCustomThemes(saved: SavedThemes): ColorTheme[] {
  return Object.entries(saved).flatMap(([id, value]) => {
    const parsed = customThemeSchema.safeParse(value)
    return parsed.success ? [{ ...parsed.data, id, isBuiltIn: false }] : []
  })
}

/** A theme by id, built in or made, when this computer can show it. */
export function findTheme(
  id: string,
  saved: SavedThemes
): ColorTheme | undefined {
  return (
    builtInThemes.find((theme) => theme.id === id) ??
    listCustomThemes(saved).find((theme) => theme.id === id)
  )
}

/** Adds or changes a theme made, and chooses it. */
export function putTheme(id: string, theme: CustomTheme): void {
  saveThemes({ ...loadThemes(), [id]: theme })
  if (loadColorTheme() !== id) saveColorTheme(id)
}

/** Deletes a theme made. When it was chosen, rcode's own takes its place. */
export function deleteTheme(id: string): void {
  const { [id]: _, ...rest } = loadThemes()
  if (loadColorTheme() === id) localStorage.setItem(THEME_KEY, DEFAULT_THEME_ID)
  saveThemes(rest)
}

/** A new id for a theme made. */
export function newThemeId(): string {
  return `custom-${crypto.randomUUID().slice(0, 8)}`
}

/** A copy of a theme, named so it's told apart, and chosen. */
export function duplicateTheme(theme: CustomTheme): string {
  const id = newThemeId()
  const name = `${theme.name} copy`.slice(0, 40)
  putTheme(id, { name, light: theme.light, dark: theme.dark })
  return id
}
