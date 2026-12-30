import { cn } from "@repo/ui/lib/utils"
import { Globe, type LucideIcon, SquareTerminal } from "lucide-react"
import { useState } from "react"

import { useServerIcon } from "@/hooks/mcp/use-server-icon"
import { findIcon } from "@/lib/mcp/icons"
import type { McpServer, OwnServer } from "@/models/mcp"

interface Props {
  name: string
  server: McpServer | null
  /** Where its CLI says it is. */
  host?: string | null
  /** The server of rcode's it is. */
  own?: OwnServer
  /** Stands for one without an icon, instead of how it's reached. */
  fallback?: LucideIcon
  className?: string
}

/** A server's own icon, the mark of what it connects to, or a plain glyph. */
export function ServerIcon({
  name,
  server,
  host,
  own,
  fallback,
  className,
}: Props) {
  const iconClass = cn("size-5 shrink-0", className)
  const { mark, site } = findIcon({ name, server, host })
  const { data: icon, isLoading } = useServerIcon({ site, own })
  const [failed, setFailed] = useState<string>()

  // Empty while it's asked, so no other icon shows for a moment.
  if (isLoading) return <span aria-hidden="true" className={iconClass} />
  if (icon && icon !== failed) {
    return (
      <img
        alt=""
        className={cn(iconClass, "rounded-sm object-contain")}
        draggable={false}
        onError={() => setFailed(icon)}
        src={icon}
      />
    )
  }
  if (mark) {
    return (
      <svg
        aria-hidden="true"
        className={iconClass}
        fill="currentColor"
        viewBox="0 0 24 24"
      >
        <path d={mark} />
      </svg>
    )
  }
  const Glyph = fallback ?? (server?.type === "stdio" ? SquareTerminal : Globe)
  return (
    <Glyph
      aria-hidden="true"
      className={cn(iconClass, !fallback && "text-muted-foreground")}
    />
  )
}
