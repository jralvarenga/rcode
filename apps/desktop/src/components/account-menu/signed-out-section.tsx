import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu"
import {
  Download,
  LogIn,
  RefreshCw,
  TerminalSquare,
  UserRound,
} from "lucide-react"

import { GH_INSTALL_URL, openExternal } from "@/lib/github"

interface Props {
  ghInstalled: boolean
  isRefreshing: boolean
  onLinkError: (message: string | null) => void
  onSignIn: () => void
  onRefresh: () => void
}

/**
 * What the account menu shows when no `gh` account is linked: why, the next
 * step (sign in with `gh`, or install it), and a manual refresh.
 */
export function SignedOutSection({
  ghInstalled,
  isRefreshing,
  onLinkError,
  onSignIn,
  onRefresh,
}: Props) {
  const Icon = ghInstalled ? UserRound : TerminalSquare

  return (
    <>
      <div className="flex items-center gap-3 px-2 py-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium">
            {ghInstalled ? "No GitHub account linked" : "GitHub CLI not found"}
          </span>
          <span className="text-xs text-muted-foreground">
            {ghInstalled
              ? "rcode uses the gh CLI's own login."
              : "Install gh to link your account."}
          </span>
        </span>
      </div>
      {ghInstalled ? (
        <DropdownMenuItem onSelect={onSignIn}>
          <LogIn />
          Sign in with gh
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem
          closeOnSelect={false}
          onSelect={() => {
            onLinkError(null)
            void openExternal(GH_INSTALL_URL).catch(() => {
              onLinkError("Couldn't open the GitHub CLI website.")
            })
          }}
        >
          <Download />
          Install GitHub CLI
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        closeOnSelect={false}
        disabled={isRefreshing}
        onSelect={onRefresh}
      >
        <RefreshCw
          className={
            isRefreshing ? "animate-spin motion-reduce:animate-none" : undefined
          }
        />
        {isRefreshing ? "Refreshing…" : "Refresh"}
      </DropdownMenuItem>
    </>
  )
}
