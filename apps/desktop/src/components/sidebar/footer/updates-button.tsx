import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { CircleArrowUp } from "lucide-react"

import { FooterButton } from "@/components/sidebar/footer/footer-button"
import { useAgentStatuses } from "@/hooks/agents/use-agent-status"
import { useSettings } from "@/hooks/use-settings"
import { agentProviders } from "@/lib/agents/providers"

/**
 * Shows whether any agent CLI has a newer version, and opens Providers,
 * where each one is updated.
 */
export function UpdatesButton() {
  const { open } = useSettings()
  const statuses = useAgentStatuses()
  const outdated = agentProviders.filter(
    (_, index) => statuses[index]?.data?.updateAvailable
  )
  const label =
    outdated.length === 0
      ? "Every agent is up to date"
      : `Update ${outdated.map(({ cli }) => cli).join(", ")}`

  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        render={
          <FooterButton
            aria-haspopup="dialog"
            onClick={() => open("providers")}
          />
        }
      >
        <CircleArrowUp />
        {outdated.length > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary"
          />
        )}
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}
