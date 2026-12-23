import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { cn } from "@repo/ui/lib/utils"
import { ChevronRight } from "lucide-react"

interface Props {
  title: string
  /** A quiet figure after the title: "1 of 2", "3". */
  meta?: React.ReactNode
  /** Actions at the far end of the title row. */
  actions?: React.ReactNode
  isDefaultOpen?: boolean
  isOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** Off for content with sticky parts, which a clipped box would hold. */
  isClipped?: boolean
  children: React.ReactNode
}

/** A part of the overview that folds away under its title. */
export function PullRequestSection({
  title,
  meta,
  actions,
  isDefaultOpen = true,
  isClipped = true,
  isOpen,
  onOpenChange,
  children,
}: Props) {
  return (
    <Collapsible
      aria-label={title}
      className="flex flex-col"
      defaultOpen={isDefaultOpen}
      open={isOpen}
      onOpenChange={onOpenChange}
      render={<section />}
    >
      <div className="flex min-h-8 items-center gap-2">
        <CollapsibleTrigger className="group/section -ml-1.5 flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none">
          <ChevronRight
            aria-hidden="true"
            className="size-3.5 transition-[rotate] duration-200 ease-panel group-data-open/section:rotate-90 motion-reduce:transition-none"
          />
          {title}
          {meta !== undefined ? (
            <span className="font-mono text-xs font-normal tabular-nums">
              {meta}
            </span>
          ) : null}
        </CollapsibleTrigger>
        {actions ? (
          <span className="ml-auto flex items-center gap-1">{actions}</span>
        ) : null}
      </div>
      <CollapsibleContent
        className={cn(
          "-mx-3 px-3 transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none",
          isClipped
            ? "h-(--collapsible-panel-height) overflow-hidden"
            : "h-auto"
        )}
      >
        <div className="pt-2 pb-1">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
