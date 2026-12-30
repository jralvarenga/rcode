import { Checkbox } from "@repo/ui/components/checkbox"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useId } from "react"

import { LiveSetup } from "@/components/devices/live-setup"
import { LoadFailed } from "@/components/load-failed"
import { useDeviceHub } from "@/hooks/devices/use-device-hub"
import { usePreferences } from "@/lib/chat/preferences"
import { isDesktopApp } from "@/lib/platform"

/** Live simulators and emulators, and whether agents can use them. */
export function DevicesPage() {
  const id = useId()
  const hub = useDeviceHub()
  const usesDevices = usePreferences((state) => state.agentsUseDevices)
  const setUsesDevices = usePreferences((state) => state.setAgentsUseDevices)

  if (!isDesktopApp) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Devices only work in the desktop app.
      </p>
    )
  }

  return (
    <div className="flex max-w-xl flex-col gap-8">
      <section className="flex items-center justify-between gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Live control</h3>
          <p className="text-muted-foreground">
            {hub.data?.isInstalled
              ? `Ready, with Expo Device Hub ${hub.data.version}.`
              : "Shows devices as live video and takes your touches and keys. It downloads Expo Device Hub, about 80 MB, and needs Node.js."}
          </p>
        </header>
        {hub.isPending ? (
          <Skeleton className="h-8 w-16" />
        ) : hub.isError ? (
          <LoadFailed refetch={hub.refetch} title="Couldn’t check live control">
            Its status isn’t available.
          </LoadFailed>
        ) : (
          !hub.data.isInstalled && <LiveSetup />
        )}
      </section>
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Agents</h3>
          <p className="text-muted-foreground">
            Agents only reach simulators and emulators, never a real phone.
          </p>
        </header>
        <div className="flex gap-3 py-1">
          <Checkbox
            aria-describedby={`${id}-description`}
            checked={usesDevices}
            className="mt-1"
            id={id}
            onCheckedChange={(checked) => setUsesDevices(checked === true)}
          />
          <label className="flex-1" htmlFor={id}>
            <span className="block font-medium">Agents can use devices</span>
            <span
              className="block text-muted-foreground"
              id={`${id}-description`}
            >
              They open apps, tap, type and take screenshots while you watch in
              the chat’s Devices panel. With “Ask first” they ask before each
              action. You can take a device back at any time.
            </span>
          </label>
        </div>
      </section>
    </div>
  )
}
