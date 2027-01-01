import { Kbd } from "@repo/ui/components/kbd"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { Settings } from "lucide-react"
import { useEffect } from "react"

import { FooterButton } from "@/components/sidebar/footer/footer-button"
import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import { useSettings } from "@/hooks/use-settings"
import { matchesShortcut } from "@/lib/shortcuts/store"
import { settingsPart } from "@/lib/window-parts"

/** Opens Settings, also bound to its shortcut, ⌘, by default. */
export function SettingsButton() {
  const { section, open } = useSettings()
  const shortcut = useShortcutLabel("settings.open")

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!matchesShortcut(event, "settings.open")) return
      event.preventDefault()
      // Already open: stay on the section being viewed.
      if (!section) open()
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [open, section])

  return (
    <Tooltip>
      <TooltipTrigger
        aria-label="Settings"
        render={
          <FooterButton
            aria-expanded={section !== undefined}
            aria-haspopup="dialog"
            onClick={() => open()}
            onPointerEnter={() =>
              void settingsPart.preload().catch(() => undefined)
            }
          />
        }
      >
        <Settings />
      </TooltipTrigger>
      <TooltipContent side="top">
        Settings
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  )
}
