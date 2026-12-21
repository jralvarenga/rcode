import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar"
import { UserRound } from "lucide-react"
import type { ComponentProps } from "react"

import type { GithubAccount } from "@/lib/github"

interface Props {
  account: GithubAccount | null
  size?: ComponentProps<typeof Avatar>["size"]
  className?: string
}

/**
 * A `gh` account's avatar, falling back to its initial, or to a neutral
 * person icon when no account is linked.
 */
export function AccountAvatar({ account, size = "sm", className }: Props) {
  return (
    <Avatar size={size} className={className}>
      {account?.avatarUrl ? (
        <AvatarImage src={account.avatarUrl} alt="" />
      ) : null}
      <AvatarFallback>
        {account ? (
          account.login.charAt(0).toUpperCase()
        ) : (
          <UserRound className="size-3.5" />
        )}
      </AvatarFallback>
    </Avatar>
  )
}
