import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { openUrl } from "@tauri-apps/plugin-opener"
import { Download, LoaderCircle } from "lucide-react"

import { FooterButton } from "@/components/sidebar/footer/footer-button"
import {
  checkAppUpdate,
  restartForAppUpdate,
  useAppUpdates,
} from "@/lib/app-updates"
import { showError } from "@/lib/errors"

const descriptions = {
  idle: "Checks GitHub for new releases automatically.",
  checking: "Checking GitHub for updates…",
  current: "You’re up to date.",
  failed: "Try checking for updates again.",
  downloading: "Downloading update…",
  ready: "Restart when you’re ready. Open terminals in rcode will close.",
  installing: "Installing update…",
  installed:
    "Update installed. Restart to use it. Open terminals in rcode will close.",
  restarting: "Restarting rcode…",
}

export function AppUpdateButton() {
  const { version, status } = useAppUpdates()
  if (!version) return null

  const { phase } = status
  const release = "version" in status ? status.version : undefined
  const ready = phase === "ready" || phase === "installed"
  const busy =
    phase === "checking" ||
    phase === "downloading" ||
    phase === "installing" ||
    phase === "restarting"
  const label = ready ? `App update ready: ${release}` : "App updates"

  return (
    <Popover>
      <PopoverTrigger
        aria-label={label}
        render={<FooterButton title={label} />}
      >
        {busy ? (
          <LoaderCircle className="motion-safe:animate-spin" />
        ) : (
          <Download />
        )}
        {ready && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary"
          />
        )}
      </PopoverTrigger>
      <PopoverContent align="end" side="top">
        <div className="flex flex-col gap-1">
          <PopoverTitle>
            {release ? `rcode ${release}` : "App updates"}
          </PopoverTitle>
          <PopoverDescription role="status">
            {phase === "downloading" && status.percent !== undefined
              ? `Downloading update… ${status.percent}%`
              : descriptions[phase]}
          </PopoverDescription>
          <span className="font-mono text-xs text-muted-foreground">
            Running version {version}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={busy}
            onClick={() =>
              void (ready ? restartForAppUpdate() : checkAppUpdate())
            }
            size="sm"
          >
            {phase === "installed"
              ? "Restart rcode"
              : ready
                ? "Restart to update"
                : "Check for updates"}
          </Button>
          {release && (
            <Button
              onClick={() => {
                const url = `https://github.com/jralvarenga/rcode/releases/tag/v${encodeURIComponent(release)}`
                void openUrl(url).catch((error: unknown) =>
                  showError(error, "Couldn’t open release notes")
                )
              }}
              size="sm"
              variant="ghost"
            >
              Release notes
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
