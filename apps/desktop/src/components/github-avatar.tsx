import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Skeleton } from "@repo/ui/components/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import {
  ArrowUpRight,
  CircleAlert,
  LoaderCircle,
  UserRound,
} from "lucide-react"
import { useState } from "react"

import { AccountAvatar } from "@/components/account-menu/account-avatar"
import { AccountHeader } from "@/components/account-menu/account-header"
import { AccountList } from "@/components/account-menu/account-list"
import { SignedOutSection } from "@/components/account-menu/signed-out-section"
import { ThemeOptions } from "@/components/account-menu/theme-options"
import {
  useHostStatus,
  useSwitchAccount,
} from "@/hooks/accounts/use-host-status"
import { openExternal } from "@/lib/external"

/**
 * The topbar account menu: the `gh` account in use, switching to another one,
 * and the appearance. Accounts are added and removed in Settings.
 */
export function GithubAvatar() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)
  const { data, isPending, error: statusError } = useHostStatus("github")
  const switching = useSwitchAccount("github")
  const accounts = data?.accounts ?? []
  const activeUser = accounts.find(({ active }) => active) ?? null
  const error =
    linkError ?? switching.error?.message ?? statusError?.message ?? null
  const label = activeUser
    ? `@${activeUser.login}`
    : "GitHub account and appearance"

  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open)
        if (open) {
          setTooltipOpen(false)
          setLinkError(null)
          if (switching.isError) switching.reset()
        }
      }}
    >
      <Tooltip
        open={!menuOpen && tooltipOpen}
        onOpenChange={(open) => setTooltipOpen(!menuOpen && open)}
      >
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${label}: open account menu`}
                />
              }
            />
          }
        >
          {isPending ? (
            <Skeleton className="size-6 rounded-full" />
          ) : (
            <AccountAvatar account={activeUser} />
          )}
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          {label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        {isPending ? (
          <div className="flex items-center gap-2 px-2 py-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
            Checking gh…
          </div>
        ) : activeUser ? (
          <>
            <AccountHeader account={activeUser} />
            <DropdownMenuSeparator />
            <DropdownMenuItem
              closeOnSelect={false}
              onSelect={() => {
                setLinkError(null)
                void openExternal(
                  `https://github.com/${activeUser.login}`
                ).catch(() =>
                  setLinkError("Couldn't open your GitHub profile.")
                )
              }}
            >
              <UserRound />
              View account
              <ArrowUpRight className="ml-auto text-muted-foreground" />
            </DropdownMenuItem>
            {accounts.length > 1 ? (
              <>
                <DropdownMenuSeparator />
                <AccountList
                  accounts={accounts}
                  activeKey={activeUser.key}
                  switchingTo={
                    switching.isPending ? (switching.variables ?? null) : null
                  }
                  onSwitch={switching.mutate}
                />
              </>
            ) : null}
          </>
        ) : statusError ? null : (
          <SignedOutSection />
        )}
        {error ? (
          <p
            role="alert"
            className="flex items-start gap-2 px-2 py-1.5 text-xs text-muted-foreground"
          >
            <CircleAlert className="mt-px size-3.5 shrink-0 text-destructive" />
            {error}
          </p>
        ) : null}
        <DropdownMenuSeparator />
        <ThemeOptions />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
