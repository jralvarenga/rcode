import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

interface Props {
  title: ReactNode
  detail: ReactNode
  /** Lets the control name the detail as its description. */
  detailId?: string
  /** Whether the detail says why the value can't work. */
  isInvalid?: boolean
  /** Puts a wide control under the text instead of beside it. */
  isStacked?: boolean
  control: ReactNode
}

/** A setting in a bordered panel: what it is, and its control. */
export function SettingRow({
  title,
  detail,
  detailId,
  isInvalid = false,
  isStacked = false,
  control,
}: Props) {
  return (
    <div
      className={cn(
        "flex min-h-16 gap-x-4 gap-y-2 py-3",
        isStacked ? "flex-col" : "flex-wrap items-center"
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="font-medium">{title}</div>
        <p
          className={cn(
            "text-sm",
            isInvalid ? "text-destructive" : "text-muted-foreground"
          )}
          id={detailId}
        >
          {detail}
        </p>
      </div>
      {control}
    </div>
  )
}
