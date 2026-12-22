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
  onSignOut: () => void
}

/** The rarer actions of an account. */
export function AccountActions({
  title,
  isDisabled,
  onSignIn,
  onSignOut,
}: Props) {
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
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut />
          Sign out…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
