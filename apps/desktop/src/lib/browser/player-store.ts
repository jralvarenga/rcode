import { create } from "zustand"

import type { Platform } from "@/lib/devices/selection"

/** What floats over a chat, or over other apps. */
export type Preview =
  | { kind: "browser"; tabId: string }
  | { kind: "device"; platform: Platform; id: string; name: string }

export type Popout = { chatId: string | undefined; preview: Preview }

type Place = { x: number; y: number; width: number }

/** The small player over each chat (picture in picture). */
export const usePlayerStore = create<{
  /** What each chat's player shows. */
  open: Record<string, Preview>
  /** Where it was put, for every chat, until rcode quits. */
  place: Partial<Record<Preview["kind"], Place>>
  /** What the window over other apps shows. */
  popout: Popout | undefined
}>(() => ({ open: {}, place: {}, popout: undefined }))

export function openPlayer(chatId: string, preview: Preview): void {
  usePlayerStore.setState(({ open }) => ({
    open: { ...open, [chatId]: preview },
  }))
}

export function closePlayer(chatId: string): void {
  usePlayerStore.setState(({ open }) => {
    const { [chatId]: _closed, ...others } = open
    return { open: others }
  })
}

export function placePlayer(kind: Preview["kind"], place: Place): void {
  usePlayerStore.setState((state) => ({
    place: { ...state.place, [kind]: place },
  }))
}
