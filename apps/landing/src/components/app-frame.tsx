import { cn } from "@repo/ui/lib/utils"
import { useEffect, useRef, useState } from "react"

/**
 * rcode's own window, running in a frame. `apps/desktop/demo` builds it from
 * the app, with made-up agents and projects behind it. It only renders in the
 * browser, so the demo can't say it's ready before anyone listens.
 */
export function AppFrame() {
  const frame = useRef<HTMLIFrameElement>(null)
  const [isReady, setIsReady] = useState(false)

  useEffect(() => {
    function onMessage({ source, data }: MessageEvent<unknown>): void {
      if (source !== frame.current?.contentWindow) return
      if (data === "rcode-demo-ready") setIsReady(true)
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [])

  return (
    <iframe
      className={cn(
        // A dark frame around a page that isn't marked dark gets no see-through.
        "size-full scheme-light transition-opacity duration-500 motion-reduce:transition-none",
        !isReady && "opacity-0"
      )}
      ref={frame}
      src="/demo/index.html"
      title="rcode, running with example projects"
    />
  )
}
