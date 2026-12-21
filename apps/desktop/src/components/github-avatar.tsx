import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar"
import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { UserRound } from "lucide-react"

import { useGithubUser } from "@/hooks/use-github-user"
import { openGithubProfile } from "@/lib/github"

/**
 * The GitHub account the `gh` CLI is signed in to. Opens the profile on
 * click, and falls back to a neutral icon when nobody is signed in.
 */
export function GithubAvatar() {
  const { user, isLoading } = useGithubUser()

  if (isLoading) {
    return (
      <div className="flex size-8 items-center justify-center">
        <Skeleton className="size-6 rounded-full" />
        <span className="sr-only">Loading GitHub account</span>
      </div>
    )
  }

  const tooltip = user
    ? user.name
      ? `${user.name} · @${user.login}`
      : `@${user.login}`
    : "Not signed in to GitHub. Run gh auth login."

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={
              user ? `Open GitHub profile of @${user.login}` : tooltip
            }
            onClick={
              user
                ? () => {
                    void openGithubProfile(user.login)
                  }
                : undefined
            }
          />
        }
      >
        <Avatar size="sm">
          {user?.avatarUrl ? <AvatarImage src={user.avatarUrl} alt="" /> : null}
          <AvatarFallback>
            {user ? (
              user.login.charAt(0).toUpperCase()
            ) : (
              <UserRound className="size-3.5" />
            )}
          </AvatarFallback>
        </Avatar>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}
