import { useEffect } from "react"

import { showError } from "@/lib/errors"

/** Shows a problem that is part of what was read, once each time it changes. */
export function useErrorToast(
  message: string | null | undefined,
  title?: string
): void {
  useEffect(() => {
    if (message) showError(message, title)
  }, [message, title])
}
