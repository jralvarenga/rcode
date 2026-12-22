import { usePreferences } from "@/lib/chat/preferences"

/** Whether a part of the sidebar is open, which is remembered. */
export function useCollapsed(id: string): {
  open: boolean
  onOpenChange: (open: boolean) => void
} {
  const open = usePreferences(({ collapsed }) => !collapsed.includes(id))
  const setCollapsed = usePreferences((state) => state.setCollapsed)
  return { open, onOpenChange: (next) => setCollapsed(id, !next) }
}
