import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import {
  type Device,
  type DeviceAction,
  deviceSchema,
  hubStatusSchema,
  type Platform,
  screenSchema,
} from "@/models/device"

export const deviceKey = ({
  platform,
  id,
}: {
  platform: Platform
  id: string
}) => `${platform}:${id}`

export const listDevices = (
  platform: Platform,
  refresh = false
): Promise<Device[]> =>
  callDesktop("list_devices", { platform, refresh }, z.array(deviceSchema))

export const startDevice = (
  platform: Platform,
  id: string,
  showWindow: boolean
) => callDesktop("start_device", { platform, id, showWindow }, z.null())

export const stopDevice = (platform: Platform, id: string) =>
  callDesktop("stop_device", { platform, id }, z.null())

/** The screen as a PNG. */
export const readFrame = (platform: Platform, id: string) =>
  callDesktop("device_frame", { platform, id }, z.instanceof(ArrayBuffer))

export const readHub = () =>
  callDesktop("device_hub_status", {}, hubStatusSchema)

export const readElements = (platform: Platform, id: string) =>
  callDesktop("device_elements", { platform, id }, screenSchema)

export const controlDevice = (
  platform: Platform,
  id: string,
  action: DeviceAction
) => callDesktop("control_device", { platform, id, action }, z.null())

export type WirelessAction = { address: string; port: number } & (
  | { kind: "pair"; code: string }
  | { kind: "connect" | "disconnect" }
)

export const androidWireless = (action: WirelessAction) =>
  callDesktop("android_wireless", { action }, z.null())
