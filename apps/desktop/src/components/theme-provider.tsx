import { getCurrentWindow } from "@tauri-apps/api/window"
import * as React from "react"

import {
  applyAppearance,
  onSystemModeChange,
  resolveMode,
} from "@/lib/appearance/apply"
import { onAppearanceChange } from "@/lib/appearance/store"
import { isDesktopApp } from "@/lib/platform"
import { matchesShortcut } from "@/lib/shortcuts/store"
import { loadTheme, onThemeChange, saveTheme, type Theme } from "@/lib/theme"

type ThemeProviderProps = {
  children: React.ReactNode
  disableTransitionOnChange?: boolean
}

type ThemeProviderState = {
  theme: Theme
  setTheme: (theme: Theme) => void
}

const ThemeProviderContext = React.createContext<
  ThemeProviderState | undefined
>(undefined)

function disableTransitionsTemporarily() {
  const style = document.createElement("style")
  style.appendChild(
    document.createTextNode(
      "*,*::before,*::after{-webkit-transition:none!important;transition:none!important}"
    )
  )
  document.head.appendChild(style)

  return () => {
    window.getComputedStyle(document.body)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        style.remove()
      })
    })
  }
}

/**
 * Matches the native window appearance to the theme so the macOS sidebar
 * vibrancy switches with it. `system` hands control back to the OS.
 */
function syncNativeTheme(theme: Theme): Promise<void> {
  if (!isDesktopApp) {
    return Promise.resolve()
  }

  return getCurrentWindow()
    .setTheme(theme === "system" ? null : theme)
    .catch((error: unknown) => {
      console.warn("Couldn't sync the window theme.", error)
    })
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  if (target.isContentEditable) {
    return true
  }

  const editableParent = target.closest(
    "input, textarea, select, [contenteditable='true']"
  )
  if (editableParent) {
    return true
  }

  return false
}

export function ThemeProvider({
  children,
  disableTransitionOnChange = true,
  ...props
}: ThemeProviderProps) {
  const theme = React.useSyncExternalStore(onThemeChange, loadTheme)

  /** Shows the chosen mode and color theme, without animating the swap. */
  const applyTheme = React.useCallback(() => {
    const restoreTransitions = disableTransitionOnChange
      ? disableTransitionsTemporarily()
      : null
    applyAppearance()
    restoreTransitions?.()
  }, [disableTransitionOnChange])

  React.useEffect(() => onAppearanceChange(applyTheme), [applyTheme])

  React.useEffect(() => {
    let cancelled = false

    async function sync(): Promise<void> {
      if (theme === "system") {
        await syncNativeTheme(theme)
        if (!cancelled) applyTheme()
        return
      }

      applyTheme()
      await syncNativeTheme(theme)
    }

    void sync()

    if (theme !== "system") {
      return () => {
        cancelled = true
      }
    }

    const stop = onSystemModeChange(applyTheme)

    return () => {
      cancelled = true
      stop()
    }
  }, [theme, applyTheme])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented) return
      if (isEditableTarget(event.target)) return
      if (!matchesShortcut(event, "appearance.toggleMode")) return

      const current = loadTheme()
      const resolved = resolveMode(current)
      saveTheme(resolved === "dark" ? "light" : "dark")
    }

    window.addEventListener("keydown", handleKeyDown)

    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [])

  const value = React.useMemo(
    () => ({
      theme,
      setTheme: saveTheme,
    }),
    [theme]
  )

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  )
}

export const useTheme = () => {
  const context = React.useContext(ThemeProviderContext)

  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider")
  }

  return context
}
