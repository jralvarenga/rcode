import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { openUrl } from "@tauri-apps/plugin-opener"
import {
  ArrowLeft,
  ArrowUpRight,
  Camera,
  ChevronDown,
  Circle,
  House,
  LayoutGrid,
  LoaderCircle,
  Lock,
  type LucideIcon,
  PanelRight,
  PictureInPicture2,
  Play,
  Power,
  RefreshCw,
  Smartphone,
  Sun,
  Wifi,
} from "lucide-react"
import { type ReactNode, useState } from "react"

import { AgentUsing } from "@/components/devices/agent-using"
import { AndroidWirelessDialog } from "@/components/devices/android-wireless-dialog"
import { DeviceFrame } from "@/components/devices/device-frame"
import { DeviceScreen } from "@/components/devices/device-screen"
import { LiveSetup } from "@/components/devices/live-setup"
import { LoadFailed } from "@/components/load-failed"
import { FromChat } from "@/components/preview/from-chat"
import { TopbarDrag } from "@/components/preview/topbar-drag"
import { TopbarAction } from "@/components/topbar-action"
import { useDeviceHub } from "@/hooks/devices/use-device-hub"
import { useDevices } from "@/hooks/devices/use-devices"
import { controlDevice, deviceKey, listDevices } from "@/lib/devices/commands"
import {
  connectionHelp,
  deviceHoldKey,
  samePhone,
} from "@/lib/devices/physical-access"
import { useDeviceSelection } from "@/lib/devices/selection"
import { showError } from "@/lib/errors"
import { invoke } from "@/lib/host/host"
import { isDesktopApp } from "@/lib/platform"
import type { DeviceButton, ListedDevice, Platform } from "@/models/device"

const platforms = {
  ios: {
    label: "iOS",
    tool: "Simulator",
    help: "https://developer.apple.com/documentation/xcode/installing-additional-simulator-runtimes",
    setup: "Add an iOS simulator in Xcode.",
  },
  android: {
    label: "Android",
    tool: "Emulator",
    help: "https://developer.android.com/studio/run/managing-avds",
    setup:
      "Connect an Android device with USB debugging or create an emulator in Android Studio.",
  },
}

/** The buttons a device has that its screen doesn't show. */
const controls: readonly {
  button: DeviceButton
  label: string
  icon: LucideIcon
  on: readonly Platform[]
  needsLive: boolean
}[] = [
  {
    button: "back",
    label: "Back",
    icon: ArrowLeft,
    on: ["android"],
    needsLive: false,
  },
  {
    button: "home",
    label: "Home",
    icon: House,
    on: ["android"],
    needsLive: false,
  },
  { button: "home", label: "Home", icon: House, on: ["ios"], needsLive: true },
  {
    button: "recents",
    label: "Open apps",
    icon: LayoutGrid,
    on: ["ios", "android"],
    needsLive: true,
  },
  {
    button: "lock",
    label: "Lock",
    icon: Lock,
    on: ["ios", "android"],
    needsLive: true,
  },
]

const statusText = {
  running: "Running",
  starting: "Starting",
  stopped: "Powered off",
  unauthorized: "USB debugging approval needed",
  offline: "Offline",
}

function label(device: ListedDevice) {
  return [
    device.runtime ?? platforms[device.platform].label,
    device.physical ? "Physical" : undefined,
    statusText[device.status],
  ]
    .filter(Boolean)
    .join(" · ")
}

export function DevicesView({
  compact = false,
  chatId,
  actions,
  fromChatId,
  onFloat,
  onMoveToTab,
  onMoveToPanel,
}: {
  compact?: boolean
  /** The chat it shows beside, whose agent can open a device here. */
  chatId?: string
  actions?: ReactNode
  /** The chat the Devices tab was opened from. */
  fromChatId?: string
  /** Floats the running device over its chat. */
  onFloat?: (device: { platform: Platform; id: string; name: string }) => void
  /** The header was dragged to the topbar. */
  onMoveToTab?: () => void
  onMoveToPanel?: () => void
}) {
  const selection = useDeviceSelection(
    ({ byChat, selection }) => (chatId && byChat[chatId]) || selection
  )
  const select = useDeviceSelection((state) => state.select)
  const setSelection = (selection: string) => select(selection, chatId)
  const hub = useDeviceHub()
  const isLive = hub.data?.isInstalled === true
  const [isPicking, setPicking] = useState(false)
  const [wirelessOpen, setWirelessOpen] = useState(false)
  const queryClient = useQueryClient()
  const desktop = isDesktopApp
  const ios = useDevices("ios")
  const androidDevices = useDevices("android")
  const inventories = [
    { platform: "ios", devices: ios },
    { platform: "android", devices: androidDevices },
  ] as const
  const list = inventories.flatMap(({ platform, devices }) =>
    (devices.data ?? []).map((device) => ({ ...device, platform }))
  )
  // A phone keeps its place when it moves between USB and Wi-Fi.
  const phone = selection?.startsWith("android:physical:")
    ? selection.slice("android:".length)
    : undefined
  const samePhones = phone
    ? list.filter((device) => device.physical && samePhone(device.id, phone))
    : []
  const selected =
    list.find((device) => deviceKey(device) === selection) ??
    samePhones.find(({ status }) => status === "running") ??
    samePhones[0] ??
    (phone
      ? undefined
      : (list.find(({ status }) => status === "running") ?? list[0]))
  const platform = selected?.platform ?? "ios"
  const android = platform === "android"
  const physical = selected?.physical === true
  const disconnected = !selected && phone !== undefined

  const action = useMutation({
    mutationFn: async ({
      command,
      platform,
      id,
      showWindow,
    }: {
      command: "start_device" | "stop_device" | "save_device_screenshot"
      platform: Platform
      id: string
      showWindow: boolean
    }) => {
      await invoke(command, { platform, id, showWindow })
    },
    onError: (error, { command }) =>
      showError(
        error,
        {
          start_device: "Couldn’t open the device",
          stop_device: "Couldn’t shut down the device",
          save_device_screenshot: "Couldn’t save the screenshot",
        }[command]
      ),
    onSettled: (_data, _error, { command, platform }) => {
      if (command !== "save_device_screenshot") {
        return queryClient.invalidateQueries({
          queryKey: ["devices", platform],
        })
      }
    },
  })

  const running = selected?.status === "running"
  const pending =
    action.isPending &&
    action.variables?.platform === platform &&
    action.variables.id === selected?.id
  const starting =
    selected?.status === "starting" ||
    (pending && action.variables?.command === "start_device" && !running)

  function run(
    command: NonNullable<typeof action.variables>["command"],
    showWindow = !compact
  ) {
    if (selected)
      action.mutate({ command, platform, id: selected.id, showWindow })
  }

  const refresh = useMutation({
    mutationFn: async () => {
      await Promise.all(
        inventories.map(async ({ platform, devices }) => {
          try {
            const found = await listDevices(platform, true)
            queryClient.setQueryData(["devices", platform], found)
          } catch {
            await devices.refetch()
          }
        })
      )
    },
  })

  function press(button: DeviceButton | "wake") {
    if (!selected) return
    const { id } = selected
    const sent =
      button === "wake"
        ? invoke("android_input", { id, input: { kind: "wake" } })
        : physical
          ? invoke("android_input", { id, input: { kind: "press", button } })
          : isLive
            ? controlDevice(platform, id, { kind: "press", button })
            : invoke("android_input", { id, input: { kind: button } })
    void sent.catch((error) =>
      showError(error, "Couldn’t send the device command")
    )
  }

  function guide(platform: Platform) {
    void openUrl(platforms[platform].help).catch((error) =>
      showError(error, "Couldn’t open the setup guide")
    )
  }

  const buttons = controls.filter(
    ({ on, needsLive }) =>
      on.includes(platform) && (physical || isLive || !needsLive)
  )

  const openSimulator = running && !android && (
    <TopbarAction
      isLabeled={!compact}
      label={compact ? "Open in Xcode’s simulator" : "Open simulator"}
      disabled={pending}
      onClick={() => run("start_device", true)}
    >
      <ArrowUpRight />
    </TopbarAction>
  )

  const picker = (
    <DropdownMenu onOpenChange={setPicking} open={isPicking}>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={
              selected
                ? `Choose device, ${selected.name} selected`
                : "Choose device"
            }
            size="sm"
            variant="ghost"
            className="min-w-0 shrink justify-start gap-2 px-1.5"
          />
        }
      >
        <Smartphone className="shrink-0 text-nav-projects" aria-hidden="true" />
        <span className="truncate">{selected?.name ?? "Choose device"}</span>
        <ChevronDown
          className="shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-64 max-w-[calc(100vw-2rem)]"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>Devices</DropdownMenuLabel>
          {list.length ? (
            <DropdownMenuRadioGroup
              value={selected && deviceKey(selected)}
              onValueChange={setSelection}
            >
              {list.map((device) => (
                <DropdownMenuRadioItem
                  key={deviceKey(device)}
                  value={deviceKey(device)}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{device.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {label(device)}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          ) : (
            <DropdownMenuLabel className="font-normal text-muted-foreground">
              {!desktop
                ? "Available in the desktop app"
                : ios.isPending || androidDevices.isPending
                  ? "Finding devices…"
                  : "No devices found"}
            </DropdownMenuLabel>
          )}
        </DropdownMenuGroup>
        {desktop && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setWirelessOpen(true)}>
              <Wifi /> Android wireless debugging
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              <RefreshCw /> Refresh devices
            </DropdownMenuItem>
            {inventories.map(
              ({ platform, devices }) =>
                !devices.isPending &&
                !devices.data?.length && (
                  <DropdownMenuItem
                    key={platform}
                    onClick={() => guide(platform)}
                  >
                    <ArrowUpRight /> {platforms[platform].label} setup
                  </DropdownMenuItem>
                )
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const heading = (
    <div className="flex min-w-0 items-center gap-2">
      {compact ? (
        picker
      ) : (
        <span className="truncate text-xs font-medium">
          {selected?.name ?? "Device preview"}
        </span>
      )}
      {selected && (
        <span
          className="flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground"
          role="status"
        >
          <Circle
            aria-hidden="true"
            className={cn(
              "size-1.5 fill-current",
              running && "text-success",
              starting && "text-working"
            )}
          />
          {physical && "Physical · "}
          {starting ? "Starting" : statusText[selected.status]}
        </span>
      )}
    </div>
  )

  return (
    <section
      aria-label="Devices"
      className="flex size-full min-h-0 flex-col overflow-hidden bg-background"
    >
      {desktop && (
        <AndroidWirelessDialog
          open={wirelessOpen}
          onOpenChange={setWirelessOpen}
        />
      )}
      <div
        className={cn(
          "grid min-h-0 flex-1",
          !compact && "grid-cols-[clamp(10rem,24%,15rem)_minmax(0,1fr)]"
        )}
      >
        {!compact && (
          <aside
            className="flex min-h-0 flex-col overflow-auto border-r bg-background p-3"
            aria-label="Devices"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2 pl-2">
              <h2 className="text-xs font-semibold text-muted-foreground">
                Devices
              </h2>
              <TopbarAction
                label="Refresh devices"
                disabled={!desktop || refresh.isPending}
                onClick={() => refresh.mutate()}
              >
                <RefreshCw
                  className={cn(
                    "size-3.5",
                    refresh.isPending && "motion-safe:animate-spin"
                  )}
                />
              </TopbarAction>
            </div>
            {!desktop ? (
              <p className="px-2 text-xs text-muted-foreground">
                Open the desktop app to use local devices.
              </p>
            ) : (
              list.length > 0 && (
                <ul className="space-y-1">
                  {list.map((device) => (
                    <li key={deviceKey(device)}>
                      <button
                        type="button"
                        aria-pressed={
                          selected && deviceKey(selected) === deviceKey(device)
                        }
                        onClick={() => setSelection(deviceKey(device))}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
                          selected &&
                            deviceKey(selected) === deviceKey(device) &&
                            "border-border bg-muted/70"
                        )}
                      >
                        <Smartphone
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span
                            className="block truncate text-xs font-medium"
                            title={device.name}
                          >
                            {device.name}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-muted-foreground">
                            {label(device)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            )}
            {desktop &&
              inventories.map(({ platform, devices }) => {
                const provider = platforms[platform]
                if (devices.isPending || devices.data?.length) return null
                return (
                  <div key={platform} className="mt-2 border-t px-2 pt-3">
                    {devices.isError ? (
                      <LoadFailed
                        refetch={devices.refetch}
                        title={`Couldn’t find ${provider.label} devices`}
                      >
                        {provider.tool} is unavailable.
                      </LoadFailed>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {provider.setup}
                      </p>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-1 -ml-2 text-muted-foreground"
                      onClick={() => guide(platform)}
                    >
                      {provider.label} setup <ArrowUpRight aria-hidden="true" />
                    </Button>
                  </div>
                )
              })}
            {desktop &&
              list.length === 0 &&
              (ios.isPending || androidDevices.isPending) && (
                <p className="px-2 text-xs text-muted-foreground" role="status">
                  Finding devices…
                </p>
              )}
          </aside>
        )}
        <div className="flex min-h-0 min-w-0 flex-col">
          <div
            className={cn(
              "flex min-h-11 shrink-0 items-center justify-between gap-2 border-b",
              compact ? "px-2" : "px-4"
            )}
          >
            {compact && onMoveToTab ? (
              <TopbarDrag
                icon={
                  <Smartphone
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-nav-projects"
                  />
                }
                label={selected?.name ?? "Devices"}
                onDrop={onMoveToTab}
                // Pressing its name opened the menu.
                onStart={() => setPicking(false)}
              >
                {heading}
              </TopbarDrag>
            ) : (
              heading
            )}
            {compact ? (
              <div className="flex shrink-0 items-center gap-0.5">
                {actions}
              </div>
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                {fromChatId && <FromChat chatId={fromChatId} />}
                {onMoveToPanel && (
                  <Button
                    className="shrink-0 text-muted-foreground"
                    onClick={onMoveToPanel}
                    size="xs"
                    variant="ghost"
                  >
                    <PanelRight /> Show beside the chat
                  </Button>
                )}
                {desktop && (
                  <TopbarAction
                    label="Android wireless debugging"
                    onClick={() => setWirelessOpen(true)}
                  >
                    <Wifi />
                  </TopbarAction>
                )}
                {openSimulator}
              </div>
            )}
          </div>
          <div className="relative flex min-h-0 flex-1 scroll-fade flex-col items-center gap-4 overflow-auto bg-muted/30 [background-image:radial-gradient(circle,var(--border)_1px,transparent_1px)] [background-size:18px_18px] p-4">
            <div className="[container-type:size] grid min-h-80 w-full min-w-0 flex-1 place-items-center">
              {physical && running && selected ? (
                <div className="size-full max-h-[90cqh] min-h-0 overflow-hidden rounded-xl border bg-card shadow-sm">
                  <DeviceScreen
                    key={selected.id}
                    id={selected.id}
                    name={selected.name}
                    platform="android"
                  />
                </div>
              ) : (
                <div className="w-full max-w-[min(19rem,46.8cqh)]">
                  <DeviceFrame android={android} showCamera={!running}>
                    {running && selected ? (
                      <DeviceScreen
                        key={`${platform}:${selected.id}`}
                        id={selected.id}
                        name={selected.name}
                        platform={platform}
                      />
                    ) : (
                      <div className="relative flex size-full flex-col items-center justify-center gap-3 px-3 pb-8 text-center">
                        <span className="grid size-10 place-items-center rounded-xl border bg-muted text-muted-foreground">
                          {starting ? (
                            <LoaderCircle className="size-4 motion-safe:animate-spin" />
                          ) : (
                            <Smartphone className="size-4" />
                          )}
                        </span>
                        <div className="max-w-full">
                          <p className="truncate text-sm font-semibold">
                            {selected?.name ??
                              (disconnected
                                ? "Device disconnected"
                                : "Device preview")}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {starting
                              ? "Waiting for the device…"
                              : selected?.status === "unauthorized" ||
                                  selected?.status === "offline"
                                ? connectionHelp(selected.status)
                                : selected
                                  ? "Ready to launch"
                                  : disconnected
                                    ? "Reconnect the Android device to resume."
                                    : "No device selected"}
                          </p>
                        </div>
                        {selected && !physical && (
                          <Button
                            size="sm"
                            className="absolute inset-x-4 bottom-[8%] rounded-full shadow-sm"
                            disabled={starting || action.isPending}
                            onClick={() => run("start_device")}
                          >
                            {starting ? (
                              <LoaderCircle className="motion-safe:animate-spin" />
                            ) : (
                              <Play />
                            )}
                            {starting ? "Starting…" : "Start device"}
                          </Button>
                        )}
                      </div>
                    )}
                  </DeviceFrame>
                </div>
              )}
            </div>
            {selected && (
              <AgentUsing chatId={chatId} device={deviceHoldKey(selected)} />
            )}
            {running && hub.data && !isLive && (
              <div className="flex w-full max-w-sm shrink-0 items-center gap-3 rounded-xl border bg-card py-2 pr-2 pl-3 shadow-sm">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  <span className="block font-medium text-foreground">
                    Control it live, and let agents use it
                  </span>
                  Downloads Expo Device Hub, about 80 MB.
                </p>
                <LiveSetup />
              </div>
            )}
            <fieldset
              aria-label="Device controls"
              className="flex shrink-0 items-center gap-0.5 rounded-xl border bg-card p-0.5 shadow-sm"
            >
              {compact && openSimulator}
              {physical && (
                <TopbarAction
                  label="Wake screen"
                  disabled={!running}
                  onClick={() => press("wake")}
                >
                  <Sun />
                </TopbarAction>
              )}
              {buttons.map(({ button, label, icon: Icon }) => (
                <TopbarAction
                  key={button}
                  label={label}
                  disabled={!running || pending}
                  onClick={() => press(button)}
                >
                  <Icon />
                </TopbarAction>
              ))}
              {buttons.length > 0 && (
                <span
                  aria-hidden="true"
                  className="mx-0.5 h-4 w-px bg-border"
                />
              )}
              <TopbarAction
                label="Save screenshot"
                disabled={!running || action.isPending}
                onClick={() => run("save_device_screenshot")}
              >
                <Camera />
              </TopbarAction>
              {onFloat && (
                <TopbarAction
                  label="Float over the chat"
                  disabled={!running}
                  onClick={() => {
                    if (!selected) return
                    const { id, name } = selected
                    onFloat({ platform, id, name })
                  }}
                >
                  <PictureInPicture2 />
                </TopbarAction>
              )}
              {selected && !physical && (
                <TopbarAction
                  label="Shut down device"
                  disabled={!running || action.isPending}
                  onClick={() => run("stop_device")}
                >
                  <Power />
                </TopbarAction>
              )}
            </fieldset>
          </div>
        </div>
      </div>
    </section>
  )
}
