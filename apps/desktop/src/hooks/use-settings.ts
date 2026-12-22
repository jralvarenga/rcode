import { useNavigate, useSearch } from "@tanstack/react-router"
import { useCallback } from "react"

import type { SettingsSectionId } from "@/lib/settings/sections"

type Settings = {
  /** The open section, or `undefined` while Settings is closed. */
  section: SettingsSectionId | undefined
  open: (section?: SettingsSectionId) => void
  close: () => void
}

/**
 * Reads and controls Settings through the `settings` search param of the
 * current page. It replaces the history entry, so back and forward only ever
 * move between pages.
 */
export function useSettings(): Settings {
  const { settings: section } = useSearch({ from: "__root__" })
  const navigate = useNavigate()

  const show = useCallback(
    (settings: SettingsSectionId | undefined) => {
      void navigate({
        to: ".",
        search: (current) => ({
          ...current,
          settings,
          usage: settings === undefined ? current.usage : undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )
  const open = useCallback(
    (next: SettingsSectionId = "providers") => show(next),
    [show]
  )
  const close = useCallback(() => show(undefined), [show])

  return { section, open, close }
}
