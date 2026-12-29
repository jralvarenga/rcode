import { cn } from "@repo/ui/lib/utils"

import { CatMascot } from "@/components/mascot/cat-mascot"
import { useComposerCat } from "@/hooks/mascot/use-composer-cat"
import { usePreferences } from "@/lib/chat/preferences"
import { CAT_FLOOR, CAT_UNITS } from "@/lib/mascot/frames"

/** Her size on the composer: one pixel of the screen per half pixel of art. */
const SIZE = CAT_UNITS
/** How far below her box she stands, so her paws meet the edge. */
const SINK = ((CAT_UNITS - CAT_FLOOR) / CAT_UNITS) * SIZE

interface Props {
  /** The chat whose agent she follows. Without one, she's just there. */
  chatId?: string
  isWriting: boolean
  /** Whether she waves the first time she's seen after rcode opens. */
  greets?: boolean
  className?: string
}

/**
 * The cat, sitting on the top edge of the composer, or of the cards stacked
 * on it, at the right. Put it in the stack's `relative` wrapper. She shows
 * what the agent is doing, and only her body takes the pointer, so the page
 * behind her stays usable.
 */
export function ComposerCat({ chatId, isWriting, greets, className }: Props) {
  const isShown = usePreferences((state) => state.showCat)
  if (!isShown) return null
  return (
    <Perch
      chatId={chatId}
      className={className}
      greets={greets}
      isWriting={isWriting}
    />
  )
}

function Perch({ chatId, isWriting, greets, className }: Props) {
  const { animation, purr, point, pet } = useComposerCat({
    chatId,
    isWriting,
    greets,
  })

  return (
    <div
      className={cn(
        "pointer-events-none absolute right-7 bottom-full z-10 select-none",
        className
      )}
      style={{ marginBottom: -SINK }}
    >
      <span
        aria-live="polite"
        className={cn(
          "absolute -top-3 left-1/2 -translate-x-1/2 font-mono text-xs whitespace-nowrap text-muted-foreground transition-[opacity,translate] duration-200 motion-reduce:transition-none",
          !purr && "translate-y-1 opacity-0"
        )}
      >
        {purr}
      </span>
      <CatMascot animation={animation} size={SIZE} />
      {/* Her body, not the empty corners of her box, takes the pointer. */}
      <button
        aria-label="Pet the mascot"
        className="pointer-events-auto absolute top-[22%] left-[22%] h-[60%] w-[56%] cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={pet}
        onPointerEnter={point}
        tabIndex={-1}
        type="button"
      />
    </div>
  )
}
