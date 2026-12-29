import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { ArrowUpRight, FolderGit2 } from "lucide-react"

import { ErrorDetails } from "@/components/error-details"
import { HostIcon } from "@/components/host-icon"
import { useRetrySync } from "@/hooks/settings/use-settings-sync"
import { openLink } from "@/lib/external"
import { describeRepository } from "@/lib/settings/repository"
import { useSettingsSync } from "@/lib/settings/sync"

interface Props {
  url: string
  onChange: () => void
}

/** The repository the settings live in, and what to do when it can't sync. */
export function ConnectedRepository({ url, onChange }: Props) {
  const error = useSettingsSync((state) => state.error)
  const retry = useRetrySync()
  const { name, hostname, host, page } = describeRepository(url)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 rounded-xl border bg-background py-2.5 pr-2.5 pl-3.5">
        {host ? (
          <HostIcon className="size-5" host={host} />
        ) : (
          <FolderGit2
            aria-hidden="true"
            className="size-5 shrink-0 text-muted-foreground"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[13px]">{name}</p>
          <p className="truncate text-xs text-muted-foreground">{hostname}</p>
        </div>
        <Button onClick={() => openLink(page)} size="sm" variant="ghost">
          Open
          <ArrowUpRight aria-hidden="true" />
        </Button>
        <Button onClick={onChange} size="sm" variant="outline">
          Change
        </Button>
      </div>
      {error && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <p className="flex-1" role="status">
            This computer’s settings aren’t up to date.
          </p>
          <ErrorDetails message={error} title="Couldn’t sync your settings" />
          <Button
            disabled={retry.isPending}
            onClick={() => retry.mutate()}
            size="xs"
            variant="outline"
          >
            {retry.isPending && <Spinner />}
            Try again
          </Button>
        </div>
      )}
    </div>
  )
}
