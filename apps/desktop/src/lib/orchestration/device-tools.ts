import { z } from "zod"

import { usePreferences } from "@/lib/chat/preferences"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
import {
  controlDevice,
  deviceKey,
  listDevices,
  readElements,
  readHub,
  startDevice,
  stopDevice,
} from "@/lib/devices/commands"
import { center, describeElement, findAgain } from "@/lib/devices/elements"
import {
  checkHold,
  holdDevice,
  holderOf,
  releaseDevice,
} from "@/lib/devices/holders"
import { takePicture } from "@/lib/devices/picture"
import { useDeviceSelection } from "@/lib/devices/selection"
import { isElsewhere } from "@/lib/host/host"
import {
  type AgentTool,
  type Caller,
  PictureAnswer,
  tool,
} from "@/lib/orchestration/tool"
import {
  type DeviceElement,
  deviceButtons,
  type ListedDevice,
  platformSchema,
} from "@/models/device"

/** CLIs give up on a call after about a minute. */
const START_SECONDS = 45
const LOOK_MS = 1000

const part = z.number().min(0).max(1)
const deviceId = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe("From device_list. The one you opened last when left out.")

/** The device each chat's agent opened last, and what it saw there. */
const opened = new Map<string, ListedDevice>()
const seen = new Map<string, readonly DeviceElement[]>()
/** The ones an agent turned on, and its chat, which may turn them off again. */
const booted = new Map<string, string>()
const seenKey = (chatId: string, device: ListedDevice) =>
  `${chatId} ${deviceKey(device)}`

async function listAll(): Promise<{
  devices: ListedDevice[]
  problems: string[]
}> {
  const problems: string[] = []
  const lists = await Promise.all(
    platformSchema.options.map(async (platform) => {
      try {
        const devices = await listDevices(platform)
        return devices.map((device) => ({ ...device, platform }))
      } catch (error) {
        problems.push(`${platform}: ${String(error)}`)
        return []
      }
    })
  )
  return { devices: lists.flat(), problems }
}

function checkAllowed(): void {
  // The devices are this window's, and the engine has none. A window that
  // shows another computer's chats would hand its agents this one's devices.
  if (isElsewhere() || !("__TAURI_INTERNALS__" in globalThis)) {
    throw new Error(
      "Devices only work while rcode's desktop app on the computer you run on has this chat open. Ask the person to open it there."
    )
  }
  if (usePreferences.getState().agentsUseDevices) return
  throw new Error(
    "The person doesn't let agents use devices. They can change it in Settings → Devices."
  )
}

/** The device a call is about, which its chat opened and still has. */
function openedDevice(
  wanted: string | undefined,
  { chat, askedId }: Caller
): ListedDevice {
  checkAllowed()
  const device = opened.get(chat.id)
  if (!device || (wanted && wanted !== device.id)) {
    throw new Error("Call device_open for this device first.")
  }
  checkHold(deviceKey(device), chat.id, askedId)
  return device
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntilRunning(device: ListedDevice): Promise<boolean> {
  const end = Date.now() + START_SECONDS * 1000
  while (Date.now() < end) {
    const now = await listDevices(device.platform)
    const found = now.find(({ id }) => id === device.id)
    if (found?.status === "running") return true
    await pause(LOOK_MS)
  }
  return false
}

function choose(
  devices: ListedDevice[],
  wanted: string | undefined,
  platform: string | undefined,
  last: ListedDevice | undefined
): ListedDevice {
  if (wanted) {
    const device = devices.find(({ id }) => id === wanted)
    if (device) return device
    throw new Error("There is no device with that id. See device_list.")
  }
  const fitting = devices.filter(
    (device) => !platform || device.platform === platform
  )
  const isLast = ({ id }: ListedDevice) => id === last?.id
  const isFree = (device: ListedDevice) => !holderOf(deviceKey(device))
  const device =
    fitting.find(isLast) ??
    fitting.find((one) => one.status === "running" && isFree(one)) ??
    fitting.find(isFree) ??
    fitting[0]
  if (device) return device
  throw new Error(
    "There is no virtual device to open. The person can add one in Xcode or Android Studio."
  )
}

/** Tools that let an agent see and use a simulator or emulator (FR-OR-6). */
export const deviceTools: readonly AgentTool[] = [
  tool({
    name: "device_list",
    description:
      "Lists the iOS simulators and Android emulators on this computer, which ones run, and which are in use by another agent. Never real phones.",
    isReadOnly: true,
    schema: z.object({}),
    run: async (_input, { chat }) => {
      checkAllowed()
      const { devices, problems } = await listAll()
      return {
        devices: devices.map((device) => {
          const holder = holderOf(deviceKey(device))
          return {
            deviceId: device.id,
            platform: device.platform,
            name: device.name,
            runtime: device.runtime,
            status: device.status,
            usedBy: holder && (holder === chat.id ? "you" : "another chat"),
          }
        }),
        problems: problems.length ? problems : undefined,
      }
    },
  }),
  tool({
    name: "device_open",
    description:
      "Opens a simulator or emulator, booting it when it's off, and shows it to the person live beside this chat. Call it before any other device tool. Without a deviceId it takes one that runs already, when there is one.",
    schema: z.object({
      deviceId: z.string().min(1).max(200).optional(),
      platform: platformSchema
        .optional()
        .describe("Which kind to open when you leave deviceId out."),
    }),
    run: async (input, { chat, askedId }) => {
      checkAllowed()
      if (!(await readHub()).isInstalled) {
        throw new Error(
          "Live devices aren't set up. Ask the person to set them up in Settings → Devices, which you can't do for them."
        )
      }
      const { devices } = await listAll()
      const device = choose(
        devices,
        input.deviceId,
        input.platform,
        opened.get(chat.id)
      )
      const key = deviceKey(device)
      holdDevice(key, chat.id, askedId)
      opened.set(chat.id, device)
      useDeviceSelection.getState().selectFor(chat.id, key)
      useWorkspacePanel.getState().showDevice(chat.id)
      let isRunning = device.status === "running"
      if (!isRunning) {
        if (device.status === "stopped") {
          await startDevice(device.platform, device.id, false)
          booted.set(key, chat.id)
        }
        isRunning = await waitUntilRunning(device)
      }
      return {
        deviceId: device.id,
        platform: device.platform,
        name: device.name,
        runtime: device.runtime,
        status: isRunning ? "running" : "starting",
        next: isRunning
          ? "device_snapshot shows what is on the screen."
          : "It's still starting. Call device_open again in a moment.",
      }
    },
  }),
  tool({
    name: "device_snapshot",
    description:
      "Reads what is on the device's screen as text: each element's ref, kind, label, value and place. Act on the refs with device_tap. Take a new one after the screen changes. When an app draws its own screen and little is listed, use device_screenshot.",
    isReadOnly: true,
    schema: z.object({ deviceId }),
    run: async (input, caller) => {
      const device = openedDevice(input.deviceId, caller)
      const { elements, isCut } = await readElements(device.platform, device.id)
      seen.set(seenKey(caller.chat.id, device), elements)
      return {
        elements: elements.map((element, index) =>
          describeElement(element, `e${index + 1}`)
        ),
        note: isCut
          ? "There is more on this screen than fits here."
          : undefined,
      }
    },
  }),
  tool({
    name: "device_screenshot",
    description:
      "Takes a picture of the device's screen for you to look at, to check a layout or what a snapshot doesn't say. Prefer device_snapshot for finding things to tap.",
    isReadOnly: true,
    schema: z.object({ deviceId }),
    run: async (input, caller) => {
      const device = openedDevice(input.deviceId, caller)
      const image = await takePicture(device.platform, device.id)
      return new PictureAnswer(
        {
          deviceId: device.id,
          places: "x and y go from 0 to 1, from the top left.",
        },
        image
      )
    },
  }),
  tool({
    name: "device_tap",
    description:
      "Taps an element of your last device_snapshot by its ref, or a place. Prefer refs: a tap on one is refused when it's gone, so it never lands on something else.",
    schema: z.object({
      deviceId,
      ref: z
        .string()
        .regex(/^e[1-9]\d{0,3}$/)
        .optional()
        .describe("Like e12."),
      x: part.optional().describe("0 is the left edge and 1 the right one."),
      y: part.optional().describe("0 is the top edge and 1 the bottom one."),
      holdMs: z
        .number()
        .int()
        .min(0)
        .max(5000)
        .default(0)
        .describe("For a long press, about 800."),
    }),
    run: async ({ ref, x, y, holdMs, ...input }, caller) => {
      const device = openedDevice(input.deviceId, caller)
      const place = ref
        ? await findPlace(ref, caller.chat.id, device)
        : x !== undefined && y !== undefined
          ? { x, y }
          : undefined
      if (!place) throw new Error("Say where to tap: a ref, or both x and y.")
      // Reading the screen takes a while, and the person can take it back.
      openedDevice(input.deviceId, caller)
      await controlDevice(device.platform, device.id, {
        kind: "tap",
        ...place,
        holdMs,
      })
      return { tapped: ref ?? place }
    },
  }),
  tool({
    name: "device_swipe",
    description:
      "Swipes from one place to another. To see more below, swipe up: from y 0.7 to y 0.3.",
    schema: z.object({
      deviceId,
      x: part,
      y: part,
      toX: part,
      toY: part,
      durationMs: z.number().int().min(50).max(5000).default(300),
    }),
    run: async ({ deviceId, ...swipe }, caller) => {
      const device = openedDevice(deviceId, caller)
      await controlDevice(device.platform, device.id, {
        kind: "swipe",
        ...swipe,
      })
      return { swiped: true }
    },
  }),
  tool({
    name: "device_type",
    description:
      "Types text into the field that has the cursor, so tap the field first. It adds to what is there. A simulator shows about 70 characters a second, so wait before you check a long text.",
    schema: z.object({
      deviceId,
      text: z.string().max(5000),
      submit: z
        .boolean()
        .default(false)
        .describe("Presses Enter once it's typed."),
    }),
    run: async ({ deviceId, text, submit }, caller) => {
      const device = openedDevice(deviceId, caller)
      await controlDevice(device.platform, device.id, {
        kind: "type",
        text,
        submit,
      })
      return { typed: [...text].length, submitted: submit }
    },
  }),
  tool({
    name: "device_press",
    description:
      "Presses a button or key. iOS has no back button: swipe from the left edge or tap the app's own.",
    schema: z.object({ deviceId, button: z.enum(deviceButtons) }),
    run: async ({ deviceId, button }, caller) => {
      const device = openedDevice(deviceId, caller)
      await controlDevice(device.platform, device.id, {
        kind: "press",
        button,
      })
      return { pressed: button }
    },
  }),
  tool({
    name: "device_launch",
    description:
      "Opens an installed app by its bundle or package id, or a link in the app that handles it. Give one of the two.",
    schema: z.object({
      deviceId,
      app: z.string().max(200).optional().describe("Like com.example.app."),
      url: z
        .string()
        .max(4096)
        .optional()
        .describe("A web address or a deep link, like myapp://settings."),
      restart: z
        .boolean()
        .default(false)
        .describe("Quits the app first when it's open."),
    }),
    run: async ({ deviceId, app, url, restart }, caller) => {
      const device = openedDevice(deviceId, caller)
      if (Boolean(app) === Boolean(url)) {
        throw new Error("Give either an app or a url.")
      }
      await controlDevice(
        device.platform,
        device.id,
        app
          ? { kind: "launch", app, restart }
          : { kind: "open", url: url ?? "" }
      )
      return { opened: app ?? url }
    },
  }),
  tool({
    name: "device_close",
    description:
      "Lets go of the device once you're done, so other agents can use it. It keeps running for the person unless you shut it down.",
    schema: z.object({
      deviceId,
      shutdown: z
        .boolean()
        .default(false)
        .describe("Also turns it off. Only for one that device_open booted."),
    }),
    run: async ({ deviceId, shutdown }, caller) => {
      const device = openedDevice(deviceId, caller)
      const key = deviceKey(device)
      if (shutdown) {
        if (booted.get(key) !== caller.chat.id) {
          throw new Error(
            "This device was running before you opened it, so leave it on."
          )
        }
        await stopDevice(device.platform, device.id)
        booted.delete(key)
      }
      releaseDevice(key, caller.chat.id)
      seen.delete(seenKey(caller.chat.id, device))
      opened.delete(caller.chat.id)
      return { closed: device.id, status: shutdown ? "stopped" : "running" }
    },
  }),
]

async function findPlace(
  ref: string,
  chatId: string,
  device: ListedDevice
): Promise<{ x: number; y: number }> {
  const wanted = seen.get(seenKey(chatId, device))?.[Number(ref.slice(1)) - 1]
  if (!wanted) {
    throw new Error(`Your last device_snapshot has no ${ref}. Take a new one.`)
  }
  const { elements } = await readElements(device.platform, device.id)
  const element = findAgain(wanted, elements)
  if (!element) {
    throw new Error(
      `${ref} isn't on the screen anymore. Take a new device_snapshot.`
    )
  }
  return center(element)
}
