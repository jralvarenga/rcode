import { Button } from "@repo/ui/components/button"
import { useIsReduced } from "@repo/ui/hooks/mascot/use-cat-frame"
import { cn } from "@repo/ui/lib/utils"
import { Pause, Play } from "lucide-react"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"

interface Props {
  /** Where the film is, for each theme. */
  light: string
  dark: string
}

const DARK = "(prefers-color-scheme: dark)"

function useIsDark(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = matchMedia(DARK)
      query.addEventListener("change", onChange)
      return () => query.removeEventListener("change", onChange)
    },
    () => matchMedia(DARK).matches,
    () => false
  )
}

/**
 * A silent loop over its still, which stays until the film has something to
 * show. It only runs on screen, and never by itself with reduced motion.
 */
export function Film({ light, dark }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const isReduced = useIsReduced()
  const isDark = useIsDark()
  const [isOnScreen, setIsOnScreen] = useState(false)
  const [choice, setChoice] = useState<"play" | "pause">()
  const [isShown, setIsShown] = useState(false)
  const src = isDark ? dark : light
  const isWanted = choice ? choice === "play" : !isReduced
  const isPlaying = isWanted && isOnScreen

  useEffect(() => {
    if (!video.current) return
    const observer = new IntersectionObserver(
      ([entry]) => setIsOnScreen(entry?.isIntersecting ?? false),
      { threshold: 0.35 }
    )
    observer.observe(video.current)
    return () => observer.disconnect()
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: another theme's film starts paused.
  useEffect(() => {
    // A browser that won't play it leaves the still.
    if (isPlaying) void video.current?.play().catch(() => undefined)
    else video.current?.pause()
  }, [isPlaying, src])

  return (
    <>
      <video
        className={cn(
          "absolute inset-0 size-full rounded-2xl",
          !isShown && "opacity-0"
        )}
        loop
        muted
        onPlaying={() => setIsShown(true)}
        playsInline
        preload="none"
        ref={video}
        src={src}
      />
      <Button
        aria-label={isWanted ? "Pause the film" : "Play the film"}
        className="absolute top-full right-0 mt-2 text-muted-foreground"
        onClick={() => setChoice(isWanted ? "pause" : "play")}
        size="icon"
        variant="ghost"
      >
        {isWanted ? <Pause /> : <Play />}
      </Button>
    </>
  )
}
