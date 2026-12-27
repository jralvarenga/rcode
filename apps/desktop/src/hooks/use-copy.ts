import { useCallback, useEffect, useRef, useState } from "react"

import { showError } from "@/lib/errors"

const COPIED_MS = 1500

/** Copies a text, and says so for a moment. */
export function useCopy(): [boolean, (text: string) => void] {
  const [isCopied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = useCallback((text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
      },
      (error: unknown) => showError(error, "Couldn’t copy it")
    )
  }, [])
  return [isCopied, copy]
}
