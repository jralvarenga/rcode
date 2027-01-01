import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

interface Props<Name extends string> {
  /** The one that shows. */
  current: Name
  icons: readonly {
    name: Name
    icon: ReactNode
    /** Where it goes while another one shows. */
    away?: string
  }[]
}

/**
 * Icons in one place that turn into each other. All of them stay there, so a
 * change of mind halfway simply plays back. Its parent is `relative`.
 */
export function TurningIcon<Name extends string>({
  current,
  icons,
}: Props<Name>) {
  return icons.map(({ name, icon, away }) => (
    <span
      aria-hidden={name !== current}
      className={cn(
        "absolute inset-0 flex items-center justify-center transition-[opacity,scale,rotate,translate,filter] duration-200 ease-panel motion-reduce:transition-none",
        name !== current && ["scale-50 opacity-0 blur-[2px]", away]
      )}
      key={name}
    >
      {icon}
    </span>
  ))
}
