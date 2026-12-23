import { useSyncExternalStore } from "react"

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  })
  return () => observer.disconnect()
}

function read(): "dark" | "light" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}

/**
 * The theme the window shows now, after "system" is resolved, for parts that
 * draw their own colors, like the diff viewer.
 */
export function useResolvedTheme(): "dark" | "light" {
  return useSyncExternalStore(subscribe, read, () => "light")
}
