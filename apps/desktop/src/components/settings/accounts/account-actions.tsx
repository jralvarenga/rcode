import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Ellipsis, LogIn, LogOut } from "lucide-react"

interface Props {
  /** Whose actions these are, for screen readers. */
  title: string
  isDisabled: boolean
  /** Signs in once more, where the button can reach this account's host. */
  onSignIn: (() => void) | null
  /** `null` where rcode doesn't sign the CLI out. */
  onSignOut: (() => void) | null
}

/** The rarer actions of an account. */
export function AccountActions({
  title,
  isDisabled,
  onSignIn,
  onSignOut,
}: Props) {
  if (!onSignIn && !onSignOut) {
    return null
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`More for ${title}`}
            disabled={isDisabled}
            className="text-muted-foreground"
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onSignIn ? (
          <DropdownMenuItem onSelect={onSignIn}>
            <LogIn />
            Sign in again
          </DropdownMenuItem>
        ) : null}
        {onSignOut ? (
          <DropdownMenuItem onSelect={onSignOut}>
            <LogOut />
            Sign out…
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
