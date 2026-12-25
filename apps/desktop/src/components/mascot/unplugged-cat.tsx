import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { useEffect, useRef, useState } from "react"

import { Sprite } from "@/components/mascot/sprite"

export type PlugState = "out" | "near" | "in"

interface Props {
  plug: PlugState
}

const cat = [
  "x.........x",
  "xx.......xx",
  "xxx.....xxx",
  "xxxxxxxxxxx",
  "xxxxxxxxxxx",
  "xxxxxxxxxxx",
  "xxxxxxxxxxx",
  "xxxxxnxxxxx",
  ".xxxxxxxxx.",
  "..ccccccc..",
  "..xxxcxxx..",
  ".xxxxxxxxx.",
  "xxxxxxxxxxx",
  "xxxxxxxxxxx",
  "xxxsxxxsxxx",
  "xxxsxxxsxxx",
]
const tailDown = ["......", "......", "......", ".x....", "xxxxxx", ".xxxxx"]
const tailUp = ["xx....", "xx....", ".xx...", "..xx..", "...xxx", "....xx"]
const cord = ["............kkk........", "kkkkkkkkkkkkk.kkkkkkkkk"]
const plugBody = ["ppp...", "ppppmm", "pppp..", "ppppmm", "ppp..."]
const outlet = ["ooooo", "ooooo", "ooooo", "ooooo", "ooooo", "ooooo", "ooooo"]

const fills = {
  x: "fill-foreground",
  n: "fill-project-pink",
  c: "fill-nav-new-chat",
  s: "fill-background/40",
  k: "fill-muted-foreground",
  p: "fill-nav-new-chat",
  m: "fill-muted-foreground",
  o: "fill-muted-foreground/40",
}

/** How far the plug slides, in pixels of the drawing. */
const travel: Record<PlugState, number> = { out: 0, near: 3, in: 8 }
const purrs = ["mrrp?", "prrr…", "not sorry", "prrrrrr"]
const PET_MS = 1100

/**
 * The cat, sitting on the cord it pulled out. Its eyes follow the pointer, and
 * it can be petted. The plug goes back in when the page is tried again.
 */
export function UnpluggedCat({ plug }: Props) {
  const sceneRef = useRef<HTMLButtonElement>(null)
  const [gaze, setGaze] = useState(0)
  const [pets, setPets] = useState(0)
  const [isPurring, setPurring] = useState(false)

  useEffect(() => {
    const follow = ({ clientX }: PointerEvent) => {
      const box = sceneRef.current?.getBoundingClientRect()
      if (!box) return
      // The cat sits in the left half of the scene.
      const offset = clientX - (box.left + box.width * 0.33)
      setGaze(Math.abs(offset) < 40 ? 0 : Math.sign(offset))
    }
    window.addEventListener("pointermove", follow)
    return () => window.removeEventListener("pointermove", follow)
  }, [])

  // Another pet starts the time over.
  useEffect(() => {
    if (!pets) return
    setPurring(true)
    const timer = window.setTimeout(() => setPurring(false), PET_MS)
    return () => window.clearTimeout(timer)
  }, [pets])

  // It watches the plug it lost.
  const look = plug === "out" ? gaze : 1

  return (
    <Button
      aria-label="Pet the cat"
      className="relative h-auto p-2 hover:bg-transparent dark:hover:bg-transparent"
      onClick={() => setPets((count) => count + 1)}
      ref={sceneRef}
      variant="ghost"
    >
      <span
        aria-live="polite"
        className={cn(
          "absolute top-0 left-[48%] font-mono text-xs text-muted-foreground transition-[opacity,translate] duration-200 motion-reduce:transition-none",
          !isPurring && "translate-y-1 opacity-0"
        )}
      >
        {pets > 0 && purrs[(pets - 1) % purrs.length]}
      </span>
      {/* A size- class keeps the button from drawing it as an icon. */}
      <svg
        aria-hidden="true"
        className="size-auto w-[min(21rem,70vw)] overflow-visible"
        shapeRendering="crispEdges"
        viewBox="0 0 48 18"
      >
        <rect className="fill-border" height={1} width={48} y={17} />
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
        <Sprite
          fills={fills}
          rows={isPurring ? tailUp : tailDown}
          x={4}
          y={11}
        />
        <Sprite fills={fills} rows={cat} x={9} y={1} />
        <g
          className="fill-background"
          style={{ transform: `translateX(${isPurring ? 0 : look}px)` }}
        >
          {/* Closed eyes are a line. */}
          <rect height={isPurring ? 1 : 2} width={2} x={11} y={6} />
          <rect height={isPurring ? 1 : 2} width={2} x={16} y={6} />
        </g>
      </svg>
    </Button>
  )
}
