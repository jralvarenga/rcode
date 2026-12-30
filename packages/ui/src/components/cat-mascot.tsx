import { useCatFrame } from "@repo/ui/hooks/mascot/use-cat-frame"
import {
  CAT_UNITS,
  type CatAnimation,
  type CatColor,
  catFrames,
  catLift,
  catName,
} from "@repo/ui/lib/mascot/frames"
import { cn } from "@repo/ui/lib/utils"
import type { SVGProps } from "react"

/** The fill of each of her colors, from the theme. */
const fills: Record<CatColor, string> = {
  ink: "fill-cat-ink",
  shade: "fill-cat-shade",
  outline: "fill-cat-outline",
  fur: "fill-cat-fur",
  tan: "fill-cat-tan",
  pink: "fill-cat-pink",
  cream: "fill-cat-cream",
  iris: "fill-cat-iris",
  steel: "fill-cat-steel",
  sage: "fill-cat-sage",
  stone: "fill-cat-stone",
  coral: "fill-cat-coral",
}

interface SpriteProps {
  animation: CatAnimation
  /** Holds her on the frame she's on. */
  isPaused?: boolean
  /** Which frame she holds while paused, in place of the one she's on. */
  restFrame?: number
}

/**
 * The cat, as paths for an SVG whose units are her half pixels, 64 a side,
 * standing on `CAT_FLOOR` whatever her pose. Put it in a drawing of its own
 * to place her in a scene.
 */
export function CatSprite({ animation, isPaused, restFrame }: SpriteProps) {
  const playing = useCatFrame(animation, isPaused)
  const index = isPaused ? (restFrame ?? playing) : playing
  const frame = catFrames(animation)[index]
  const lift = catLift(animation)
  return (
    <g transform={lift ? `translate(0 ${-lift})` : undefined}>
      {frame?.paths.map(({ color, d }) => (
        <path className={fills[color]} d={d} key={color} />
      ))}
    </g>
  )
}

type Props = SpriteProps &
  Omit<SVGProps<SVGSVGElement>, "children" | "viewBox"> & {
    /** Her width and height, in pixels. Multiples of 64 keep her crispest. */
    size?: number
  }

/** rcode's cat, doing one of her animations. */
export function CatMascot({
  animation,
  isPaused,
  restFrame,
  size = CAT_UNITS,
  className,
  ...props
}: Props) {
  return (
    <svg
      aria-label={catName(animation)}
      className={cn("shrink-0", className)}
      height={size}
      role="img"
      shapeRendering="crispEdges"
      viewBox={`0 0 ${CAT_UNITS} ${CAT_UNITS}`}
      width={size}
      {...props}
    >
      <CatSprite
        animation={animation}
        isPaused={isPaused}
        restFrame={restFrame}
      />
    </svg>
  )
}
