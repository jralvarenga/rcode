import { cn } from "@repo/ui/lib/utils"
import { Globe, Mail } from "lucide-react"
import { useState } from "react"

import { HostIcon } from "@/components/host-icon"
import type { HostId } from "@/models/accounts/connection"

interface Props {
  host?: HostId
  favicon?: string
  mail?: boolean
  className?: string
}

/** Shows a bundled forge mark, a website favicon, or a generic link icon. */
export function WebLinkIcon({ host, favicon, mail, className }: Props) {
  const [failed, setFailed] = useState<string>()
  const iconClass = cn("size-4 shrink-0", className)

  if (host) return <HostIcon className={iconClass} host={host} />
  if (mail) return <Mail aria-hidden="true" className={iconClass} />
  if (!favicon || favicon === failed)
    return <Globe aria-hidden="true" className={iconClass} />

  return (
    <img
      alt=""
      className={cn(
        iconClass,
        // Many icons are black on nothing, which the dark theme would hide.
        "rounded-xs object-contain dark:bg-foreground dark:p-px"
      )}
      draggable={false}
      loading="lazy"
      onError={() => setFailed(favicon)}
      referrerPolicy="no-referrer"
      src={favicon}
    />
  )
}
