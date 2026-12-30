import { z } from "zod"
import { create } from "zustand"

import { takeBack } from "@/lib/devices/holders"

const KEY = "rcode.physicalAndroidAccess"
const PREFIX = "physical:"

/**
 * A phone the person lets agents use, by its hardware serial, with the id
 * agents know it by. That id is random, so it says nothing about the phone.
 */
const grantSchema = z.object({
  name: z.string().max(200),
  agentId: z.string().regex(/^phone-[0-9a-f]{16}$/),
})
const grantsSchema = z.record(z.string().regex(/^[\w.-]{1,64}$/), grantSchema)
export type Grant = z.infer<typeof grantSchema>

function load(): Record<string, Grant> {
  try {
    return grantsSchema.parse(JSON.parse(localStorage.getItem(KEY) ?? "{}"))
  } catch {
    return {}
  }
}

function newAgentId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return `phone-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`
}

/**
 * Consent stays in this computer's local storage, never synced. Taking it
 * back holds the phone away from agents first and saves after, and allowing
 * saves first, so a failed save never leaves a phone allowed.
 */
export const usePhysicalAccess = create<{
  allowed: Record<string, Grant>
  setAllowed: (hardware: string, name: string, enabled: boolean) => void
}>((set, get) => ({
  allowed: load(),
  setAllowed: (hardware, name, enabled) => {
    const allowed = { ...get().allowed }
    const before = allowed[hardware]
    if (enabled) {
      if (before) return
      allowed[hardware] = { name, agentId: newAgentId() }
      localStorage.setItem(KEY, JSON.stringify(allowed))
      set({ allowed })
      return
    }
    delete allowed[hardware]
    set({ allowed })
    if (before) takeBack(holdKey(before.agentId))
    localStorage.setItem(KEY, JSON.stringify(allowed))
  },
}))

type Identified = { id: string; physical?: boolean }

/** The serial the phone itself reports, the same on USB and Wi-Fi. */
export const hardwareSerial = (id: string): string | undefined =>
  id.startsWith(PREFIX) ? id.split("|")[1] : undefined

/** The serial or address adb reaches it at. */
export const adbSerial = (id: string): string | undefined =>
  id.startsWith(PREFIX) ? id.slice(PREFIX.length).split("|")[0] : undefined

export const grantOf = (id: string): Grant | undefined => {
  const hardware = hardwareSerial(id)
  const { allowed } = usePhysicalAccess.getState()
  return hardware !== undefined && Object.hasOwn(allowed, hardware)
    ? allowed[hardware]
    : undefined
}

export const physicalAllowed = (id: string) => grantOf(id) !== undefined

/** What agents call a device. A phone's serial and address never reach them. */
export const agentIdOf = (device: Identified): string | undefined =>
  device.physical ? grantOf(device.id)?.agentId : device.id

const holdKey = (agentId: string) => `physical-android:${agentId}`

/** The key holders use. It names a phone by its agent id, never its serial. */
export const deviceHoldKey = (device: Identified & { platform: string }) => {
  if (!device.physical) return `${device.platform}:${device.id}`
  return holdKey(grantOf(device.id)?.agentId ?? "none")
}

/** Takes a phone's serials and address out of what goes to an agent. */
export function scrub(text: string, devices: readonly Identified[]): string {
  const secrets = devices
    .filter(({ physical }) => physical)
    .flatMap(({ id }) => {
      const adb = adbSerial(id)
      const host = adb?.match(/^\[?([^\]]+?)\]?:\d+$/)?.[1]
      return [adb, host, hardwareSerial(id)]
    })
    .filter((secret): secret is string => Boolean(secret && secret.length > 2))
    .sort((a, b) => b.length - a.length)
  return secrets.reduce(
    (scrubbed, secret) => scrubbed.split(secret).join("the device"),
    text
  )
}

/** Whether two listings are the same phone, across USB and Wi-Fi. */
export function samePhone(a: string, b: string): boolean {
  const [first, second] = [hardwareSerial(a), hardwareSerial(b)]
  if (first !== undefined && second !== undefined) return first === second
  // An unauthorized phone doesn't say its serial, so its address has to do.
  return adbSerial(a) !== undefined && adbSerial(a) === adbSerial(b)
}

export const physicalConsent =
  "Ask the person to allow agent access for this device in Settings → Devices."

export function connectionHelp(status: "unauthorized" | "offline") {
  return status === "unauthorized"
    ? "Unlock the device and allow USB debugging when prompted."
    : "Reconnect the device and allow USB debugging if prompted."
}
