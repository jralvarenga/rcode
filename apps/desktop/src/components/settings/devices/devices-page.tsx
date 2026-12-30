import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useId, useState } from "react"

import { AndroidWirelessDialog } from "@/components/devices/android-wireless-dialog"
import { LiveSetup } from "@/components/devices/live-setup"
import { LoadFailed } from "@/components/load-failed"
import { useDeviceHub } from "@/hooks/devices/use-device-hub"
import { useDevices } from "@/hooks/devices/use-devices"
import { usePreferences } from "@/lib/chat/preferences"
import {
  connectionHelp,
  hardwareSerial,
  usePhysicalAccess,
} from "@/lib/devices/physical-access"
import { showError } from "@/lib/errors"
import { isDesktopApp } from "@/lib/platform"

/** Live setup, wireless debugging and device access. */
export function DevicesPage() {
  const id = useId()
  const [wirelessOpen, setWirelessOpen] = useState(false)
  const android = useDevices("android")
  const allowed = usePhysicalAccess((state) => state.allowed)
  const setAllowed = usePhysicalAccess((state) => state.setAllowed)
  const physical = (android.data ?? []).filter((device) => device.physical)
  // Only a list that was read can say which allowed phones aren't there.
  const disconnected = android.isSuccess
    ? Object.entries(allowed).filter(
        ([serial]) =>
          !physical.some((device) => hardwareSerial(device.id) === serial)
      )
    : []
  const hub = useDeviceHub()

  function change(serial: string, name: string, enabled: boolean) {
    try {
      setAllowed(serial, name, enabled)
    } catch (error) {
      showError(
        error,
        enabled
          ? "Couldn’t allow agents to use this device"
          : "Agents can’t use this device now, but rcode couldn’t save that"
      )
    }
  }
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
      <AndroidWirelessDialog
        open={wirelessOpen}
        onOpenChange={setWirelessOpen}
      />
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
        <header className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="text-base font-medium">Physical Android devices</h3>
            <p className="text-muted-foreground">
              Connect by USB with USB debugging enabled, or pair over Wi-Fi.
              Allow agent access for each device you want to share.
            </p>
          </div>
          <Button
            className="shrink-0"
            variant="outline"
            onClick={() => setWirelessOpen(true)}
          >
            Wireless debugging
          </Button>
        </header>
        {physical.map((device, index) => {
          const serial = hardwareSerial(device.id)
          const hasAccess =
            serial !== undefined && Object.hasOwn(allowed, serial)
          return (
            <div className="flex items-start gap-3" key={device.id}>
              <Checkbox
                id={`${id}-physical-${index}`}
                checked={hasAccess}
                disabled={!serial}
                onCheckedChange={(checked) => {
                  if (serial) change(serial, device.name, checked === true)
                }}
              />
              <label className="flex-1" htmlFor={`${id}-physical-${index}`}>
                <span className="block font-medium">
                  Allow agents to use {device.name}
                </span>
                <span className="block text-muted-foreground">
                  {device.status === "offline" ||
                  device.status === "unauthorized"
                    ? connectionHelp(device.status)
                    : !serial
                      ? "Agents can’t use it: it has no serial of its own, or another connected device has the same one."
                      : (device.runtime ?? "Connected")}
                </span>
              </label>
            </div>
          )
        })}
        {disconnected.map(([deviceId, { name }]) => (
          <div
            className="flex items-center justify-between gap-3"
            key={deviceId}
          >
            <span className="text-muted-foreground">{name} · Disconnected</span>
            <Button
              onClick={() => change(deviceId, name, false)}
              size="sm"
              variant="outline"
            >
              Revoke access
            </Button>
          </div>
        ))}
      </section>
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Agents</h3>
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
