// Remote access, turned on, with made-up devices paired from T3 Code's apps.
import type { ConnectStatus, RemoteStatus } from "@/models/remote"

import { now } from "./projects"

const DAY = 86_400_000

export const remoteStatus: RemoteStatus = {
  isEnabled: true,
  isRunning: true,
  name: "Tuna Shop Mac",
  port: 3783,
  hasMoved: false,
  addresses: [],
  devices: [
    {
      id: "demo-phone",
      label: "Demo iPhone",
      deviceType: "mobile",
      os: "iOS",
      canOperate: true,
      canUseTerminals: true,
      createdAt: now - 9 * DAY,
      lastSeenAt: now,
      isConnected: true,
      isComputer: false,
      isBrowser: false,
    },
    {
      id: "demo-laptop",
      label: "Demo laptop",
      deviceType: "desktop",
      os: "macOS",
      canOperate: true,
      canUseTerminals: true,
      createdAt: now - 20 * DAY,
      lastSeenAt: now - 2 * DAY,
      isConnected: false,
      isComputer: false,
      isBrowser: false,
    },
  ],
}

export const connectStatus: ConnectStatus = {
  isOn: true,
  account: "demo@example.com",
  phase: { kind: "online" },
  apps: [
    {
      label: "Demo iPad",
      deviceType: "tablet",
      os: "iPadOS",
      isConnected: true,
    },
  ],
  phoneNotifications: true,
  hookBase: null,
}
