import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { ArrowUpRight } from "lucide-react"

import { LoadFailed } from "@/components/load-failed"
import { SettingRow } from "@/components/settings/worktrees/setting-row"
import { useAutoCleanUp } from "@/hooks/storage/use-auto-clean-up"
import { useInstallMole, useMole } from "@/hooks/storage/use-mole"
import { useSettings } from "@/hooks/use-settings"
import { openLink } from "@/lib/external"

const MOLE_URL = "https://github.com/tw93/Mole"

/** Freeing space on the whole Mac: an agent that looks, and the CLI it uses. */
export function CleanUp({ freeSpace }: { freeSpace: string | undefined }) {
  const { cleanUp, state } = useAutoCleanUp()
  const { open } = useSettings()

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-base font-medium">Clean up this Mac</h3>
      <div className="flex flex-col divide-y rounded-xl border px-4">
        <SettingRow
          control={
            state === "noModel" ? (
              <Button
                onClick={() => open("providers")}
                size="sm"
                variant="outline"
              >
                Connect an agent
              </Button>
            ) : (
              <Button
                disabled={state === "loading"}
                onClick={() => cleanUp(freeSpace)}
                size="sm"
              >
                Auto clean up
              </Button>
            )
          }
          detail="An agent looks, you pick what it deletes."
          title="Find what can go"
        />
        <MoleRow />
      </div>
    </section>
  )
}

function MoleRow() {
  const mole = useMole()
  const { install, isInstalling } = useInstallMole()

  if (mole.isError && !mole.data) {
    return (
      <LoadFailed
        className="py-3"
        refetch={mole.refetch}
        title="Couldn’t look for Mole"
      >
        Mole isn’t available right now.
      </LoadFailed>
    )
  }

  const { installed, version } = mole.data ?? {}
  return (
    <SettingRow
      control={
        <div className="flex shrink-0 items-center gap-1">
          <Button
            aria-label="Mole on GitHub"
            className="text-muted-foreground"
            onClick={() => openLink(MOLE_URL)}
            size="sm"
            variant="ghost"
          >
            GitHub
            <ArrowUpRight aria-hidden="true" />
          </Button>
          {installed === undefined ? (
            <Skeleton className="h-8 w-16" />
          ) : installed ? (
            <span className="px-2 text-success">Installed</span>
          ) : (
            <Button
              disabled={isInstalling}
              onClick={install}
              size="sm"
              variant="outline"
            >
              {isInstalling && <Spinner />}
              {isInstalling ? "Installing…" : "Install"}
            </Button>
          )}
        </div>
      }
      detail="Helps the agent find more."
      title={
        <span className="flex items-baseline gap-2">
          Mole
          <span className="font-mono text-xs font-normal text-muted-foreground">
            {version ? `mo ${version}` : "mo"}
          </span>
        </span>
      }
    />
  )
}
