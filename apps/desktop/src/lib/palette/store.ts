import { create } from "zustand"

type PaletteState = {
  isOpen: boolean
  /** Goes up every time it opens, so each search starts over. */
  visit: number
}

/** The command palette, opened from anywhere, over any page. */
export const usePalette = create<PaletteState>()(() => ({
  isOpen: false,
  visit: 0,
}))

export function openPalette(): void {
  usePalette.setState(({ visit }) => ({ isOpen: true, visit: visit + 1 }))
}

export function closePalette(): void {
  usePalette.setState({ isOpen: false })
}
