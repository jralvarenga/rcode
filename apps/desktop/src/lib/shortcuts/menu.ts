import { invoke } from "@/lib/host/host"
import { isMacTauri } from "@/lib/platform"
import { toAccelerator } from "@/lib/shortcuts/keys"
import { bindingsOf, onShortcutsChange, shortcuts } from "@/lib/shortcuts/store"

/** Each menu bar item's keys, as accelerators, `null` for none. */
function menuKeys(): Record<string, string | null> {
  return Object.fromEntries(
    shortcuts.flatMap(({ id, menu }) => {
      if (!menu) return []
      const [first] = bindingsOf(id)
      return [[menu, (first && toAccelerator(first)) ?? null]]
    })
  )
}

/**
 * Keeps the macOS menu bar's items on the keys chosen, from launch on. The
 * page runs those keys itself and stops them from reaching the menu, so a
 * press runs once: the menu only tells the page when the page let it by.
 */
export function startMenuKeys(): void {
  if (!isMacTauri) return
  let last = ""
  function send(): void {
    const keys = menuKeys()
    const next = JSON.stringify(keys)
    if (next === last) return
    last = next
    invoke("set_menu_keys", { keys }).catch((error: unknown) => {
      console.warn("Couldn’t change the menu bar’s keys.", error)
    })
  }
  send()
  onShortcutsChange(send)
}
