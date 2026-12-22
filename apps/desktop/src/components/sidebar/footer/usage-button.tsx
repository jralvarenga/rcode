import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { ChartNoAxesColumn } from "lucide-react"

import { FooterButton } from "@/components/sidebar/footer/footer-button"
import { useUsageDialog } from "@/hooks/usage/use-usage-dialog"

/** Opens the local agent usage dialog. */
export function UsageButton() {
  const { isOpen, open } = useUsageDialog()

  return (
    <Tooltip>
      <TooltipTrigger
        aria-label="Usage"
        render={
          <FooterButton
            aria-expanded={isOpen}
            aria-haspopup="dialog"
            onClick={open}
          />
        }
      >
        <ChartNoAxesColumn />
      </TooltipTrigger>
      <TooltipContent side="top">Usage</TooltipContent>
    </Tooltip>
  )
}
