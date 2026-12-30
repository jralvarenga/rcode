import { useSyncExternalStore } from "react"
import type { ShortcutOverrides } from "@/lib/shortcuts/overrides"
import type { ShortcutId } from "@/lib/shortcuts/registry"
import {
  loadShortcuts,
  onShortcutsChange,
  shortcutLabel,
} from "@/lib/shortcuts/store"

/**
 * How a shortcut's keys are shown now (`⌘T`, `Ctrl+T`), for hints in menus
 * and tooltips, or `undefined` when it has none.
 */
export function useShortcutLabel(id: ShortcutId): string | undefined {
  return useSyncExternalStore(onShortcutsChange, () => shortcutLabel(id))
}

/** How several shortcuts' keys are shown, in the same order. */
export function useShortcutLabels(
  ids: readonly ShortcutId[]
): (string | undefined)[] {
  // One string, so the snapshot only changes when a label does.
  const joined = useSyncExternalStore(onShortcutsChange, () =>
    ids.map((id) => shortcutLabel(id) ?? "").join("\n")
  )
  return joined.split("\n").map((label) => label || undefined)
}

/** The keys chosen on this computer, for the Keyboard page. */
export function useShortcutOverrides(): ShortcutOverrides {
  return useSyncExternalStore(onShortcutsChange, loadShortcuts)
}
