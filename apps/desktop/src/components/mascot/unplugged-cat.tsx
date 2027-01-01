import { Button } from "@repo/ui/components/button"
import { CatSprite } from "@repo/ui/components/cat-mascot"
import {
  useCatMoment,
  useFidgets,
  usePets,
} from "@repo/ui/hooks/mascot/use-cat-moments"
import { CAT_FLOOR, type CatAnimation } from "@repo/ui/lib/mascot/frames"
import { cn } from "@repo/ui/lib/utils"
import { Sprite } from "@/components/mascot/sprite"

export type PlugState = "out" | "near" | "in"

interface Props {
  plug: PlugState
  /** Whether the page crashed again right after it was tried. */
  isAgain?: boolean
}

const cord = ["............kkk........", "kkkkkkkkkkkkk.kkkkkkkkk"]
const plugBody = ["ppp...", "ppppmm", "pppp..", "ppppmm", "ppp..."]
const outlet = ["ooooo", "ooooo", "ooooo", "ooooo", "ooooo", "ooooo", "ooooo"]

const fills = {
  k: "fill-muted-foreground",
  p: "fill-nav-new-chat",
  m: "fill-muted-foreground",
  o: "fill-muted-foreground/40",
}

/** How far the plug slides, in pixels of the drawing. */
const travel: Record<PlugState, number> = { out: 0, near: 3, in: 8 }
/** Where the ground is, in pixels of the drawing. */
const GROUND = 17
/** Where her drawing starts. Its units are half pixels of this one. */
const CAT_X = -3

/** What she does about the plug, when she isn't fidgeting or purring. */
function plugMood(plug: PlugState, isAgain: boolean): CatAnimation {
  // The button is pointed at: she watches the plug, ears down.
  if (plug === "near") return "awaiting-approval"
  if (plug === "in") return "success"
  // The second time, she naps on it. Nobody's looking.
  return isAgain ? "nap" : "idle"
}

/**
 * The cat, sitting on the cord she pulled out. She fidgets, watches the plug
 * when the button is pointed at, cheers when it goes back in, and purrs when
 * she's petted.
 */
export function UnpluggedCat({ plug, isAgain = false }: Props) {
  const { moment, play } = useCatMoment()
  const { pet, purr } = usePets(play)
  useFidgets(plug === "out" && !isAgain && !moment, play)
  // The plug goes in for a moment only, so it comes before a fidget.
  const animation = (plug === "out" && moment) || plugMood(plug, isAgain)

  return (
    <Button
      aria-label="Pet the mascot"
      className="relative h-auto p-2 hover:bg-transparent dark:hover:bg-transparent"
      onClick={pet}
      variant="ghost"
    >
      <span
        aria-live="polite"
        className={cn(
          "absolute top-0 left-[24%] font-mono text-xs text-muted-foreground transition-[opacity,translate] duration-200 motion-reduce:transition-none",
          animation !== "purr" && "translate-y-1 opacity-0"
        )}
      >
        {animation === "purr" && purr}
      </span>
      {/* A size- class keeps the button from drawing it as an icon. */}
      <svg
        aria-hidden="true"
        className="size-auto w-[min(21rem,70vw)] overflow-visible"
        shapeRendering="crispEdges"
        viewBox="0 -6 48 24"
      >
        <rect className="fill-border" height={1} width={48} y={GROUND} />
        <g
          className="transition-transform duration-300 ease-panel motion-reduce:transition-none"
          style={{ transform: `translateX(${travel[plug]}px)` }}
        >
          <Sprite fills={fills} rows={cord} x={9} y={13} />
          <Sprite fills={fills} rows={plugBody} x={28} y={12} />
        </g>
        {/* The outlet is see-through, and the prongs go inside. */}
        <rect className="fill-background" height={7} width={5} x={40} y={10} />
        <Sprite fills={fills} rows={outlet} x={40} y={10} />
        <rect
          className={plug === "in" ? "fill-success" : "fill-destructive"}
          height={1}
          width={1}
          x={43}
          y={11}
        />
        {plug === "in" && (
          <g className="animate-appear fill-working [--appear-delay:200ms] motion-reduce:animate-none">
            <rect height={2} width={1} x={38} y={7} />
            <rect height={1} width={1} x={36} y={9} />
            <rect height={2} width={1} x={41} y={6} />
          </g>
        )}
        {/* Her paws on the ground, over the end of the cord. */}
        <g
          transform={`translate(${CAT_X} ${GROUND - CAT_FLOOR / 2}) scale(0.5)`}
        >
          <CatSprite animation={animation} />
        </g>
      </svg>
    </Button>
  )
}
