import { useNavigate, useSearch } from "@tanstack/react-router"

type UsageDialogState = {
  isOpen: boolean
  open: () => void
  close: () => void
}

/** Opens or closes Usage on the current page without adding a history entry. */
export function useUsageDialog(): UsageDialogState {
  const { usage, settings } = useSearch({ from: "__root__" })
  const navigate = useNavigate()

  function show(visible: boolean): void {
    void navigate({
      to: ".",
      search: (current) => ({ ...current, usage: visible ? true : undefined }),
      replace: true,
    })
  }
  return {
    isOpen: usage === true && settings === undefined,
    open: () => show(true),
    close: () => show(false),
  }
}
