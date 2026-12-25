import { usePreferences } from "@/lib/chat/preferences"

/**
 * Whether a part of the sidebar is open, which is remembered. It's open until
 * someone closes it, or the other way around with `startsClosed`.
 */
export function useCollapsed(
  id: string,
  startsClosed = false
): {
  open: boolean
  onOpenChange: (open: boolean) => void
} {
  // Only what was changed is kept, so these have a name of their own.
  const key = startsClosed ? `opened:${id}` : id
  const isChanged = usePreferences(({ collapsed }) => collapsed.includes(key))
  const setCollapsed = usePreferences((state) => state.setCollapsed)
  return {
    open: isChanged === startsClosed,
    onOpenChange: (next) => setCollapsed(key, next === startsClosed),
  }
}
