import { cn } from "@repo/ui/lib/utils"

import { openLink } from "@/lib/external"
import { serverAddress } from "@/lib/terminal/describe"
import type { TerminalServer } from "@/models/terminal"

interface Props {
  server: TerminalServer
  /** How much there is room for: `:5173`, `Vite :5173` or with its host. */
  detail?: "port" | "name" | "full"
  /** Only shows it, inside something that is clicked itself. */
  isStatic?: boolean
  className?: string
}

/**
 * A server that is up: a green dot and its address, which opens it in the
 * browser when it's a website.
 */
export function ServerChip({
  server,
  detail = "full",
  isStatic = false,
  className,
}: Props) {
  const { name, port, isWeb } = server
  const address = serverAddress(server)
  const text = (
    <>
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-success"
      />
      {detail !== "port" && <span className="truncate font-sans">{name}</span>}
      <span className={cn("shrink-0", detail !== "port" && "opacity-75")}>
        {detail === "full" ? address : `:${port}`}
      </span>
    </>
  )
  const look = cn(
    "inline-flex h-5 min-w-0 shrink-0 items-center gap-1.5 rounded-full bg-success/10 px-2 font-mono text-xs text-foreground/80 tabular-nums",
    className
  )
  if (!isWeb || isStatic) {
    return (
      <span className={look} title={`${name} on ${address}`}>
        {text}
      </span>
    )
  }
  return (
    <button
      aria-label={`Open ${name} at ${address}`}
      className={cn(
        look,
        "outline-hidden transition-colors hover:bg-success/20 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none"
      )}
      onClick={(event) => {
        event.stopPropagation()
        openLink(`http://${address}`)
      }}
      title={`Open ${name} at ${address}`}
      type="button"
    >
      {text}
    </button>
  )
}
