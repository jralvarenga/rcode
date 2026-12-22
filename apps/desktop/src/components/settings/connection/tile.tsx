import { Skeleton } from "@repo/ui/components/skeleton"
import { TabsTrigger } from "@repo/ui/components/tabs"
import { cn } from "@repo/ui/lib/utils"
import { CircleAlert, LoaderCircle } from "lucide-react"
import type { ReactNode } from "react"

import type { ConnectionSummary } from "@/lib/connection-summary"

interface Props {
  value: string
  name: string
  /** The brand mark, filling the space it gets. */
  mark: ReactNode
  /** Null while the connection is being checked. */
  summary: ConnectionSummary | null
  isConnected: boolean
}

/** A connection to pick. Its mark lights up once it's connected. */
export function Tile({ value, name, mark, summary, isConnected }: Props) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        "h-auto min-w-0 flex-col gap-3 rounded-xl border-border px-2 pt-5 pb-4 font-normal text-foreground after:hidden dark:text-foreground",
        "hover:bg-muted/50 group-data-[variant=default]/tabs-list:data-active:shadow-none",
        "data-[selected]:border-foreground/40 data-[selected]:bg-muted/60 dark:data-[selected]:border-foreground/40 dark:data-[selected]:bg-muted/60"
      )}
    >
      <span
        className={cn(
          "flex size-8 transition-[opacity,filter] duration-300 motion-reduce:transition-none",
          !isConnected && "opacity-45 grayscale dark:brightness-300"
        )}
      >
        {mark}
      </span>
      <span className="flex w-full min-w-0 flex-col items-center">
        <span className="max-w-full truncate text-base leading-6 font-medium">
          {name}
        </span>
        {summary ? (
          <span
            className={cn(
              "flex max-w-full items-center gap-1 text-sm leading-5 text-muted-foreground",
              summary.tone === "error" && "text-destructive"
            )}
          >
            {summary.tone === "busy" ? (
              <LoaderCircle
                aria-hidden="true"
                className="size-3.5 motion-safe:animate-spin"
              />
            ) : summary.tone === "error" ? (
              <CircleAlert aria-hidden="true" className="size-3.5" />
            ) : null}
            <span className="truncate">{summary.label}</span>
          </span>
        ) : (
          <Skeleton className="my-0.5 h-4 w-16" />
        )}
      </span>
    </TabsTrigger>
  )
}
