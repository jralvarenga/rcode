import { useSyncExternalStore } from "react"

import { COLORS_ATTRIBUTE } from "@/lib/appearance/apply"

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", COLORS_ATTRIBUTE],
  })
  return () => observer.disconnect()
}

function read(): string {
  const root = document.documentElement
  return `${root.className}|${root.getAttribute(COLORS_ATTRIBUTE) ?? ""}`
}

/**
 * Changes whenever the window's colors do, light and dark or a color theme,
 * for parts that copy them somewhere the page's CSS doesn't reach.
 */
export function useThemeColors(): string {
  return useSyncExternalStore(subscribe, read, () => "")
}
