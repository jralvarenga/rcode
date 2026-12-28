import { useEffect, useState } from "react"

import { useHost } from "@/lib/host/host"

/** A server is usually there sooner, and then nothing should flash by. */
const PATIENCE_MS = 1500

/** Whether the window can't show the chats, and should say why instead. */
export function useHostNotice(): boolean {
  const status = useHost((state) => state.status)
  const isConnecting = status === "connecting"
  const [isSlow, setSlow] = useState(false)

  useEffect(() => {
    if (!isConnecting) return
    const timer = window.setTimeout(() => setSlow(true), PATIENCE_MS)
    return () => window.clearTimeout(timer)
  }, [isConnecting])

  return (
    status === "taken" ||
    status === "lost" ||
    status === "signedOut" ||
    (isConnecting && isSlow)
  )
}
