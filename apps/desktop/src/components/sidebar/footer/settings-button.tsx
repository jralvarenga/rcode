import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { Settings } from "lucide-react"
import { useEffect } from "react"

import { FooterButton } from "@/components/sidebar/footer/footer-button"
import { useSettings } from "@/hooks/use-settings"

/** Opens Settings, also bound to ⌘,. */
export function SettingsButton() {
  const { section, open } = useSettings()

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key !== ",") return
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
          />
        }
      >
        <Settings />
      </TooltipTrigger>
      <TooltipContent side="top">Settings</TooltipContent>
    </Tooltip>
  )
}
