import { Button } from "@repo/ui/components/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { Check, Copy } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"

import { useCopy } from "@/hooks/use-copy"
import { formatFullTime, formatMessageTime } from "@/lib/chat/message-time"

/** Long enough that crossing the row on the way elsewhere shows nothing. */
const TOOLTIP_DELAY_MS = 400

/** An icon that gives way to another one in the same place. */
const swap =
  "col-start-1 row-start-1 transition-[opacity,scale] duration-200 ease-panel motion-reduce:transition-none"

interface MessageActionsProps extends ComponentProps<"div"> {
  /** Shows them without pointing at the message. */
  isPinned?: boolean
}

/**
 * The quiet row under a message. It keeps its place while hidden, so nothing
 * moves when it fades in. The message it belongs to is a `group/actions`.
 */
export function MessageActions({
  isPinned = false,
  className,
  ...props
}: MessageActionsProps) {
  return (
    <div
      className={cn(
        "flex h-6 items-center gap-1 text-xs text-muted-foreground transition-[opacity,translate] duration-200 ease-panel motion-reduce:transition-none",
        !isPinned &&
          "-translate-y-0.5 opacity-0 group-hover/actions:translate-y-0 group-hover/actions:opacity-100 has-focus-visible:translate-y-0 has-focus-visible:opacity-100 has-aria-expanded:translate-y-0 has-aria-expanded:opacity-100",
        className
      )}
      {...props}
    />
  )
}

interface MessageActionProps
  extends Omit<
    ComponentProps<typeof Button>,
    "aria-label" | "children" | "size" | "variant"
  > {
  label: string
  /** Its icon. Missing where a menu's trigger gives it. */
  children?: ReactNode
}

/** An icon button under a message, with a tooltip that names it. */
export function MessageAction({
  label,
  className,
  children,
  ...props
}: MessageActionProps) {
  return (
    <Tooltip delay={TOOLTIP_DELAY_MS}>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            className={cn("[&_svg:not([class*='size-'])]:size-3.5", className)}
            size="icon-xs"
            variant="ghost"
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

interface CopyActionProps {
  label: string
  text: string
}

/** Copies a message. Its icon turns into a check for a moment. */
export function CopyAction({ label, text }: CopyActionProps) {
  const [isCopied, copy] = useCopy()
  return (
    <>
      <MessageAction label={label} onClick={() => copy(text)}>
        <span className="grid">
          <Copy
            aria-hidden="true"
            className={cn(swap, "size-3.5", isCopied && "scale-50 opacity-0")}
          />
          <Check
            aria-hidden="true"
            className={cn(
              swap,
              "size-3.5 text-success",
              !isCopied && "scale-50 opacity-0"
            )}
          />
        </span>
      </MessageAction>
      <span aria-live="polite" className="sr-only">
        {isCopied ? "Copied" : ""}
      </span>
    </>
  )
}

/** When a message was sent, with the whole date on hover. */
export function MessageTime({ at }: { at: number }) {
  return (
    <time
      className="px-1 tabular-nums"
      dateTime={new Date(at).toISOString()}
      title={formatFullTime(at)}
    >
      {formatMessageTime(at)}
    </time>
  )
}
