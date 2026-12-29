import {
  Collapsible,
  CollapsibleContent,
} from "@repo/ui/components/collapsible"
import { RadioGroupItem } from "@repo/ui/components/radio-group"
import { type ReactNode, useId } from "react"

interface Props {
  value: string
  title: string
  description: string
  isChosen: boolean
  /** What to do next, shown under the option once it's chosen. */
  children?: ReactNode
}

/** One way to sync, which opens what it needs when it's chosen. */
export function SyncOption({
  value,
  title,
  description,
  isChosen,
  children,
}: Props) {
  const id = useId()
  return (
    <div>
      <div className="flex gap-3 px-5 py-4">
        <RadioGroupItem
          aria-describedby={`${id}-description`}
          className="mt-0.5"
          id={id}
          value={value}
        />
        <label className="flex-1" htmlFor={id}>
          <span className="block font-medium">{title}</span>
          <span
            className="block text-muted-foreground"
            id={`${id}-description`}
          >
            {description}
          </span>
        </label>
      </div>
      {children && (
        <Collapsible open={isChosen}>
          <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
            <div className="pt-1 pr-5 pb-5 pl-12">{children}</div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}
