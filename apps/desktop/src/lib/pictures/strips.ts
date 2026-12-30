import { create } from "zustand"

import { dropPicture } from "@/lib/pictures/pending"
import type { ChatAttachment } from "@/models/chat"

const NONE: ChatAttachment[] = []

/** The pictures under each text field, by what the field is for. */
const useStrips = create<{ strips: Record<string, ChatAttachment[]> }>()(
  () => ({ strips: {} })
)

export function useStrip(key: string): ChatAttachment[] {
  return useStrips(({ strips }) => strips[key] ?? NONE)
}

export function readStrip(key: string): ChatAttachment[] {
  return useStrips.getState().strips[key] ?? NONE
}

export function addToStrip(key: string, pictures: ChatAttachment[]): void {
  change(key, [...readStrip(key), ...pictures])
}

/** Takes one out for good. */
export function removeFromStrip(key: string, id: string): void {
  dropPicture(id)
  change(
    key,
    readStrip(key).filter((picture) => picture.id !== id)
  )
}

/** Empties a field whose pictures went on with its text. */
export function clearStrip(key: string): void {
  change(key, [])
}

/** Empties a field that was left, along with its pictures. */
export function dropStrip(key: string): void {
  for (const { id } of readStrip(key)) dropPicture(id)
  clearStrip(key)
}

function change(key: string, pictures: ChatAttachment[]): void {
  const { [key]: _, ...others } = useStrips.getState().strips
  useStrips.setState({
    strips: pictures.length ? { ...others, [key]: pictures } : others,
  })
}
