import { Globe, SquareTerminal } from "lucide-react"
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
}

/** A server's own icon, the mark of what it connects to, or a plain glyph. */
export function ServerIcon({ name, server, host, own }: Props) {
  const { mark, site } = findIcon({ name, server, host })
  const { data: icon, isLoading } = useServerIcon({ site, own })
  const [failed, setFailed] = useState<string>()

  // Empty while it's asked, so no other icon shows for a moment.
  if (isLoading) return <span aria-hidden="true" className="size-5 shrink-0" />
  if (icon && icon !== failed) {
    return (
      <img
        alt=""
        className="size-5 shrink-0 rounded-sm object-contain"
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
        className="size-5 shrink-0"
        fill="currentColor"
        viewBox="0 0 24 24"
      >
        <path d={mark} />
      </svg>
    )
  }
  const Glyph = server?.type === "stdio" ? SquareTerminal : Globe
  return (
    <Glyph
      aria-hidden="true"
      className="size-5 shrink-0 text-muted-foreground"
    />
  )
}
