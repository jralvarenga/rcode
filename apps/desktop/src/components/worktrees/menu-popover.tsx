import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { type ReactElement, type ReactNode, useRef, useState } from "react"

interface Props {
  /** The button, with what it says as `children`. */
  trigger: ReactElement
  children: ReactNode
  /** What it opens, with its search. It gets a way to close it. */
  content: (close: () => void) => ReactNode
}

/** A button that opens a searchable list. */
export function MenuPopover({ trigger, children, content }: Props) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0"
        initialFocus={() => box.current?.querySelector("input") ?? null}
        ref={box}
      >
        {open && content(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}
