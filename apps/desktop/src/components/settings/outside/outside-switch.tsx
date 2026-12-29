import { Switch } from "@repo/ui/components/switch"
import { cn } from "@repo/ui/lib/utils"
import { TriangleAlert } from "lucide-react"

import { CopyField } from "@/components/settings/outside/copy-field"
import { useEnableOutside } from "@/hooks/outside/use-outside"
import type { OutsideStatus } from "@/models/outside"

interface Props {
  status: OutsideStatus
}

/** Whether apps outside rcode can connect, and the addresses they use. */
export function OutsideSwitch({ status }: Props) {
  const enable = useEnableOutside()
  const { isEnabled, isRunning, url, tunnelUrl } = status
  const state = isRunning
    ? "Ready to connect"
    : isEnabled
      ? "Unavailable"
      : "Off"

  return (
    <section
      aria-label="Let other apps use rcode"
      className="overflow-hidden rounded-2xl border bg-card shadow-xs"
    >
      <div className="flex items-start gap-4 bg-muted/35 px-5 py-5 @min-[27rem]:px-6">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
          <p
            className="inline-flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground"
            role="status"
          >
            <span
              className={cn(
                "size-1.5 rounded-full bg-muted-foreground",
                isRunning && "bg-success",
                isEnabled && !isRunning && "bg-warning"
              )}
            />
            {state}
          </p>
          <h3 className="text-xl font-medium tracking-tight">
            Let other apps use rcode
          </h3>
          <p className="text-sm/5 text-muted-foreground">
            Claude Code in a terminal, Codex, ChatGPT and other MCP apps can
            read rcode’s chats and, if you let them, start and message them.
            Each app signs in once and you approve it here.
          </p>
        </div>
        <Switch
          aria-label="Let other apps use rcode"
          checked={isEnabled}
          className="mt-1"
          disabled={enable.isPending}
          onCheckedChange={(checked) => enable.mutate(checked)}
        />
      </div>
      {isRunning && (
        <dl className="grid gap-x-4 gap-y-2 border-t px-5 py-4 @min-[27rem]:grid-cols-[auto_minmax(0,1fr)] @min-[27rem]:items-center @min-[27rem]:px-6">
          <dt className="text-xs text-muted-foreground">On this computer</dt>
          <dd className="min-w-0">
            <CopyField label="Address" value={url} />
          </dd>
          <dt className="text-xs text-muted-foreground">From anywhere</dt>
          <dd className="min-w-0">
            {tunnelUrl ? (
              <CopyField label="Address from anywhere" value={tunnelUrl} />
            ) : (
              <p className="text-xs text-muted-foreground">
                Turn on T3 Connect in Remote access to get an HTTPS address that
                cloud apps like ChatGPT can reach.
              </p>
            )}
          </dd>
        </dl>
      )}
      {isEnabled && !isRunning && (
        <p
          className="flex gap-2 border-t bg-warning/8 px-5 py-3 text-warning"
          role="status"
        >
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          rcode couldn’t start listening. Turn it off and back on to retry.
        </p>
      )}
    </section>
  )
}
