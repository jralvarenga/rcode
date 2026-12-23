import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar"
import { cn } from "@repo/ui/lib/utils"

import type { Person } from "@/models/pull-request"

interface Props {
  person: Person | null
  size?: "sm" | "default"
  className?: string
}

/** A GitHub account's picture, or its first letter. */
export function PersonAvatar({ person, size = "sm", className }: Props) {
  return (
    <Avatar
      className={cn(
        size === "sm" && !className && "data-[size=sm]:size-5",
        className
      )}
      size={size === "sm" ? "sm" : "default"}
    >
      {person?.avatarUrl ? (
        <AvatarImage
          alt=""
          src={`${person.avatarUrl}${person.avatarUrl.includes("?") ? "&" : "?"}s=64`}
        />
      ) : null}
      <AvatarFallback className="text-[10px]">
        {(person?.login ?? "?").slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  )
}
