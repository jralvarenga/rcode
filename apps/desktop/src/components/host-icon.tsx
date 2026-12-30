import { cn } from "@repo/ui/lib/utils"

import azure from "@/assets/hosts/azure-devops.svg"
import bitbucket from "@/assets/hosts/bitbucket.svg"
import forgejo from "@/assets/hosts/forgejo.svg"
import github from "@/assets/hosts/github.svg"
import gitlab from "@/assets/hosts/gitlab.svg"
import origin from "@/assets/hosts/origin.svg"
import type { HostId } from "@/models/accounts/connection"

const icons = {
  azure,
  bitbucket,
  bitbucketDataCenter: bitbucket,
  forgejo,
  github,
  gitlab,
  origin,
}

interface Props {
  host: HostId
  className?: string
}

/** A code host's mark, in the current text color when it has a single one. */
export function HostIcon({ host, className }: Props) {
  if (host === "github" || host === "origin") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat",
          className
        )}
        style={{ maskImage: `url("${icons[host]}")` }}
      />
    )
  }
  return (
    <img
      alt=""
      className={cn("size-4 shrink-0 object-contain", className)}
      draggable={false}
      src={icons[host]}
    />
  )
}
