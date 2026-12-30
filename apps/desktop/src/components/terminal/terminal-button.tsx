import { SquareTerminal } from "lucide-react"

import { TopbarAction } from "@/components/topbar-action"
import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import {
  toggleDrawer,
  useIsTerminalTab,
} from "@/hooks/terminal/use-terminal-keys"
import { useTerminalStore } from "@/lib/terminal/store"

interface Props {
  scope: string
  folder?: string
}

/** Shows and hides the terminal of the page, in the topbar. */
export function TerminalButton({ scope, folder }: Props) {
  const isOpen = useTerminalStore(({ open }) => Boolean(open[scope]))
  const shortcut = useShortcutLabel("terminal.toggle")
  if (useIsTerminalTab()) return null
  return (
    <TopbarAction
      aria-expanded={isOpen}
      className="data-[active=true]:bg-accent data-[active=true]:text-foreground"
      data-active={isOpen}
      label={isOpen ? "Hide terminal" : "Show terminal"}
      onClick={() => toggleDrawer(scope, folder)}
      shortcut={shortcut}
    >
      <SquareTerminal />
    </TopbarAction>
  )
}
