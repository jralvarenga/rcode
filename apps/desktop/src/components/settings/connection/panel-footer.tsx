import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { ArrowUpRight, RefreshCw } from "lucide-react"

import { openExternal } from "@/lib/external"

interface Props {
  cli: string
  /** What identifies the CLI on this computer, like its version or path. */
  detail: string
  docsUrl: string
  isRefreshing: boolean
  onRefresh: () => void
}

/** The CLI behind a connection, for when something needs checking. */
export function PanelFooter({
  cli,
  detail,
  docsUrl,
  isRefreshing,
  onRefresh,
}: Props) {
  const docs = useMutation({ mutationFn: openExternal })

  return (
    <footer className="mt-8 flex flex-wrap items-center gap-1 border-t pt-3 text-muted-foreground">
      <p
        title={detail}
        className="min-w-0 flex-1 truncate font-mono text-xs select-text"
      >
        {detail}
      </p>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`${cli} docs`}
        onClick={() => docs.mutate(docsUrl)}
      >
        Docs
        <ArrowUpRight aria-hidden="true" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={isRefreshing}
        onClick={onRefresh}
      >
        <RefreshCw
          aria-hidden="true"
          className={cn(isRefreshing && "motion-safe:animate-spin")}
        />
        Check again
      </Button>
      {docs.error ? (
        <p role="alert" className="basis-full text-destructive">
          {docs.error.message}
        </p>
      ) : null}
    </footer>
  )
}
