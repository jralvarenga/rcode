import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu"
import { Settings, UserRound } from "lucide-react"

import { useSettings } from "@/hooks/use-settings"

/** What the account menu shows without a GitHub account: where to add one. */
export function SignedOutSection() {
  const { open } = useSettings()

  return (
    <>
      <div className="flex items-center gap-3 px-2 py-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <UserRound className="size-4" />
        </span>
        <span className="text-sm font-medium">No GitHub account</span>
      </div>
      <DropdownMenuItem onSelect={() => open("accounts")}>
        <Settings />
        Open account settings
      </DropdownMenuItem>
    </>
  )
}
