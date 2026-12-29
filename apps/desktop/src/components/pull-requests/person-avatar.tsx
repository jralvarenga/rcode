import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar"
import { cn } from "@repo/ui/lib/utils"

import type { Person } from "@/models/pull-request"

interface Props {
  person: Person | null
  size?: "sm" | "default"
  className?: string
}

/**
 * The picture of an account on any host, or its first letter. Only https
 * pictures are loaded, and GitHub's are asked for at the size shown.
 */
export function PersonAvatar({ person, size = "sm", className }: Props) {
  const src = person?.avatarUrl ? avatarSource(person.avatarUrl) : undefined
  return (
    <Avatar
      className={cn(
        size === "sm" && !className && "data-[size=sm]:size-5",
        className
      )}
      size={size === "sm" ? "sm" : "default"}
    >
      {src ? <AvatarImage alt="" src={src} /> : null}
      <AvatarFallback className="text-[10px]">
        {(person?.login ?? "?").slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  )
}

/** The address to load a picture from, when it's one to load. */
function avatarSource(url: string): string | undefined {
  if (!url.startsWith("https://")) return undefined
  const isGithub = /^https:\/\/[\w.-]*githubusercontent\.com\//.test(url)
  return isGithub ? `${url}${url.includes("?") ? "&" : "?"}s=64` : url
}
