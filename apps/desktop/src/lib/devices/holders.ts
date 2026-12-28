import { create } from "zustand"

import { isRunning, useChatStore } from "@/lib/chat/store"

/** A chat and the last message its person sent when its agent got the device. */
type Hold = { chatId: string; askedId: string | undefined }

/**
 * Which chat's agent uses each device, by `deviceKey`. Only one can at a time.
 * It's kept in memory: after a restart no agent is using any.
 */
export const useDeviceHolders = create<{
  held: Partial<Record<string, Hold>>
  /** The ones the person took back, and from which message of which chat. */
  taken: Partial<Record<string, Hold>>
}>(() => ({ held: {}, taken: {} }))

const isWorking = (chatId: string) =>
  isRunning(useChatStore.getState().chats[chatId])

/** The chat whose agent is at work with a device. One that is done isn't. */
export function holderOf(key: string): string | undefined {
  const chatId = useDeviceHolders.getState().held[key]?.chatId
  return chatId && isWorking(chatId) ? chatId : undefined
}

/** Lets a chat's agent use a device, or says why it can't. */
export function holdDevice(
  key: string,
  chatId: string,
  askedId: string | undefined
): void {
  const { held, taken } = useDeviceHolders.getState()
  const stopped = taken[key]
  if (stopped?.chatId === chatId && stopped.askedId === askedId) {
    throw new Error(
      "The person took this device back. Don't use it again until they ask you to."
    )
  }
  const holder = holderOf(key)
  if (holder && holder !== chatId) {
    throw new Error(
      "The agent of another chat is using this device. Open another one, or go on once it's done."
    )
  }
  useDeviceHolders.setState({
    held: { ...held, [key]: { chatId, askedId } },
  })
}

/** Checks that a chat still has the device it opened. */
export function checkHold(
  key: string,
  chatId: string,
  askedId: string | undefined
): void {
  const { held } = useDeviceHolders.getState()
  // Its next message can go on where it was, unless another agent has it.
  holdDevice(key, chatId, askedId)
  if (held[key]?.chatId !== chatId) {
    throw new Error(
      "Someone else used this device since you opened it. Take a new device_snapshot before you go on."
    )
  }
}

export function releaseDevice(key: string, chatId: string): void {
  useDeviceHolders.setState(({ held }) =>
    held[key]?.chatId === chatId ? { held: { ...held, [key]: undefined } } : {}
  )
}

/** The person wants the device, so its agent can't use it until they write again. */
export function takeBack(key: string): void {
  useDeviceHolders.setState(({ held, taken }) => ({
    held: { ...held, [key]: undefined },
    taken: { ...taken, [key]: held[key] },
  }))
}
