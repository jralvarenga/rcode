import { CatMascot } from "@repo/ui/components/cat-mascot"
import {
  useCatMoment,
  useFidgets,
  usePets,
} from "@repo/ui/hooks/mascot/use-cat-moments"
import {
  CAT_FLOOR,
  CAT_UNITS,
  type CatAnimation,
} from "@repo/ui/lib/mascot/frames"
import { cn } from "@repo/ui/lib/utils"

interface Props {
  animation: CatAnimation
  /** Multiples of 64 keep her pixels crisp. */
  size: number
  className?: string
}

/**
 * The cat, standing on the top edge of the `relative` box she's in. A click
 * pets her, and she fidgets while she has nothing to do.
 */
export function PettedCat({ animation, size, className }: Props) {
  const { moment, play } = useCatMoment()
  const { pet, purr } = usePets(play)
  useFidgets(animation === "idle" && !moment, play)

  return (
    <div
      className={cn(
        "pointer-events-none absolute bottom-full z-10 select-none",
        className
      )}
      style={{ marginBottom: -((CAT_UNITS - CAT_FLOOR) / CAT_UNITS) * size }}
    >
      <span
        aria-live="polite"
        className={cn(
          "absolute top-0 left-1/2 -translate-x-1/2 rounded-md bg-card px-1.5 font-mono text-sm whitespace-nowrap text-card-foreground transition-opacity duration-200 motion-reduce:transition-none",
          moment !== "purr" && "opacity-0"
        )}
      >
        {purr}
      </span>
      <CatMascot animation={moment ?? animation} size={size} />
      <button
        aria-label="Pet the cat"
        className="pointer-events-auto absolute top-[22%] left-[22%] h-[60%] w-[56%] rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring"
        onClick={pet}
        type="button"
      />
    </div>
  )
}
