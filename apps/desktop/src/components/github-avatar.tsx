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
  UserPlus,
  UserRound,
} from "lucide-react"

import { useState } from "react"

import { AccountAvatar } from "@/components/account-menu/account-avatar"
import { AccountHeader } from "@/components/account-menu/account-header"
import { AccountList } from "@/components/account-menu/account-list"
import { SignedOutSection } from "@/components/account-menu/signed-out-section"
import { ThemeOptions } from "@/components/account-menu/theme-options"
import { useGithubUser } from "@/hooks/use-github-user"
import { openGithubProfile } from "@/lib/github"

/**
 * The topbar account menu: the `gh` account (profile, switching, adding one,
 * or signing in) and the light, dark or system appearance.
 */
export function GithubAvatar() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)
  const {
    state,
    isRefreshing,
    switchingTo,
    error,
    refresh,
    switchAccount,
    signIn,
  } = useGithubUser()
  const activeUser = state?.activeUser ?? null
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
          {state ? (
            <AccountAvatar account={activeUser} />
          ) : (
            <Skeleton className="size-6 rounded-full" />
          )}
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          {label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        {state === null ? (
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
                void openGithubProfile(activeUser.login).catch(() => {
                  setLinkError("Couldn't open your GitHub profile.")
                })
              }}
            >
              <UserRound />
              View account
              <ArrowUpRight className="ml-auto text-muted-foreground" />
            </DropdownMenuItem>
            {state.accounts.length > 1 ? (
              <>
                <DropdownMenuSeparator />
                <AccountList
                  accounts={state.accounts}
                  activeLogin={activeUser.login}
                  switchingTo={switchingTo}
                  onSwitch={(login) => {
                    void switchAccount(login)
                  }}
                />
              </>
            ) : null}
            <DropdownMenuItem
              onSelect={() => {
                void signIn()
              }}
            >
              <UserPlus />
              Add account
            </DropdownMenuItem>
          </>
        ) : (
          <SignedOutSection
            ghInstalled={state.ghInstalled}
            isRefreshing={isRefreshing}
            onLinkError={setLinkError}
            onSignIn={() => {
              void signIn()
            }}
            onRefresh={() => {
              void refresh()
            }}
          />
        )}
        {linkError || error ? (
          <p
            role="alert"
            className="flex items-start gap-2 px-2 py-1.5 text-xs text-muted-foreground"
          >
            <CircleAlert className="mt-px size-3.5 shrink-0 text-destructive" />
            {linkError ?? error}
          </p>
        ) : null}
        <DropdownMenuSeparator />
        <ThemeOptions />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
