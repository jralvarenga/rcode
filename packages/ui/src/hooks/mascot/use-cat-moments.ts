import { type CatAnimation, catCycleMs } from "@repo/ui/lib/mascot/frames"
import { useCallback, useEffect, useRef, useState } from "react"

type Moment = { animation: CatAnimation; cycles: number; id: number }

/**
 * Something she does once, over whatever she was doing: a hop when a message
 * goes out, a purr when she's petted. A new one takes the place of the last.
 */
export function useCatMoment() {
  const [moment, setMoment] = useState<Moment>()
  const count = useRef(0)

  const play = useCallback((animation: CatAnimation, cycles = 1) => {
    count.current += 1
    setMoment({ animation, cycles, id: count.current })
  }, [])

  useEffect(() => {
    if (!moment) return
    const timer = window.setTimeout(
      () => setMoment(undefined),
      catCycleMs(moment.animation) * moment.cycles
    )
    return () => window.clearTimeout(timer)
  }, [moment])

  return { moment: moment?.animation, play }
}

/** What she does now and then while nothing goes on, the common ones twice. */
const FIDGETS: readonly CatAnimation[] = [
  "tail-flick",
  "ear-twitch",
  "look-around",
  "tail-flick",
  "ear-twitch",
  "look-around",
  "stretch",
  "yawn",
]
const FIDGET_MIN_MS = 7000
const FIDGET_MAX_MS = 16_000

/** Plays a fidget at a random moment while she's idle. */
export function useFidgets(
  isIdle: boolean,
  play: (animation: CatAnimation) => void
): void {
  useEffect(() => {
    if (!isIdle) return
    const wait = FIDGET_MIN_MS + Math.random() * (FIDGET_MAX_MS - FIDGET_MIN_MS)
    const timer = window.setTimeout(() => {
      const fidget = FIDGETS[Math.floor(Math.random() * FIDGETS.length)]
      if (fidget) play(fidget)
    }, wait)
    return () => window.clearTimeout(timer)
  }, [isIdle, play])
}

const PURRS = ["prrr…", "mrrp?", "prrrrrr", "mew"]

/** Petting her: she purrs, and says so, a different way each time. */
export function usePets(play: (animation: CatAnimation) => void) {
  const [pets, setPets] = useState(0)
  const pet = useCallback(() => {
    setPets((count) => count + 1)
    play("purr")
  }, [play])
  return { pet, purr: pets > 0 ? PURRS[(pets - 1) % PURRS.length] : undefined }
}

/**
 * The value, changing no more often than once per `holdMs`, so a quick run
 * of tool calls doesn't make her flicker between poses. It always ends on the
 * latest.
 */
export function useSteady<T>(value: T, holdMs: number): T {
  const [shown, setShown] = useState(value)
  const since = useRef(0)

  useEffect(() => {
    if (Object.is(value, shown)) return
    const show = () => {
      since.current = Date.now()
      setShown(value)
    }
    const wait = since.current + holdMs - Date.now()
    if (wait <= 0) {
      show()
      return
    }
    const timer = window.setTimeout(show, wait)
    return () => window.clearTimeout(timer)
  }, [value, shown, holdMs])

  return shown
}
