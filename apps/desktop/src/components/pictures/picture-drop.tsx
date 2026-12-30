import { ImagePlus } from "lucide-react"

/** Says that what is dragged over a field can be let go there. */
export function PictureDrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-1 z-10 flex items-center justify-center gap-2 rounded-[inherit] border border-dashed border-ring bg-card/95 text-sm font-medium"
    >
      <ImagePlus className="size-4" />
      Drop to add
    </div>
  )
}
