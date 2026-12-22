import { SidebarMenuButton, SidebarMenuItem } from "@repo/ui/components/sidebar"
import { Settings } from "lucide-react"
import { useEffect } from "react"

import { useSettings } from "@/hooks/use-settings"

/** Sidebar row that opens Settings, also bound to ⌘,. */
export function SettingsItem() {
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
    <SidebarMenuItem>
      <SidebarMenuButton
        aria-haspopup="dialog"
        aria-expanded={section !== undefined}
        onClick={() => open()}
        className="rounded-lg text-sidebar-foreground/85 transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none [&_svg]:text-sidebar-foreground/60 hover:[&_svg]:text-sidebar-accent-foreground"
      >
        <Settings />
        <span>Settings</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
