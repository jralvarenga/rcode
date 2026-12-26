import { cn } from "@repo/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { Bot, SquareTerminal } from "lucide-react"
import { z } from "zod"

import { LogoMark } from "@/components/logo-mark"
import { callDesktop } from "@/lib/desktop"
import type { ListedTerminal } from "@/models/terminal"

interface Props extends Pick<ListedTerminal, "kind" | "appPath"> {
  className?: string
}

/** Where a terminal is open: that app's own icon, rcode's mark or an agent. */
export function AppMark({ kind, appPath, className }: Props) {
  const { data: icon } = useQuery({
    queryKey: ["app-icon", appPath],
    queryFn: () =>
      callDesktop("app_icon", { path: appPath }, z.string().nullable()),
    enabled: appPath !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  })
  const look = cn("size-5 shrink-0", className)
  if (icon) {
    return <img alt="" className={look} draggable={false} src={icon} />
  }
  if (kind === "own") return <LogoMark aria-hidden="true" className={look} />
  const Icon = kind === "agent" ? Bot : SquareTerminal
  return <Icon aria-hidden="true" className={cn(look, "p-0.5")} />
}
