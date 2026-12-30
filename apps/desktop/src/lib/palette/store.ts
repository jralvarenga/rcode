import { create } from "zustand"

type PaletteState = {
  isOpen: boolean
  /** Goes up every time it opens, so each search starts over. */
  visit: number
  /** The chat window it was opened from, which has no palette of its own. */
  fromChat?: string
}

/** The command palette, opened from anywhere, over any page. */
export const usePalette = create<PaletteState>()(() => ({
  isOpen: false,
  visit: 0,
}))

export function openPalette(): void {
  usePalette.setState(({ visit }) => ({
    isOpen: true,
    visit: visit + 1,
    fromChat: undefined,
  }))
}

/** Opens it for a chat window, whose chat its actions then act on. */
export function openPaletteFrom(chatId: string): void {
  usePalette.setState(({ visit }) => ({
    isOpen: true,
    visit: visit + 1,
    fromChat: chatId,
  }))
}

export function closePalette(): void {
  usePalette.setState({ isOpen: false })
}
