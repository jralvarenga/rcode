import { Kbd } from "@repo/ui/components/kbd"

import { useNavigationHistory } from "@/contexts/navigation-history"
import { resolveRoute } from "@/lib/routes"

/**
 * Stand-in for the page of the current route until the real pages exist.
 */
export function RoutePlaceholder() {
  const { current } = useNavigationHistory()
  const route = resolveRoute(current)

  return (
    <div className="flex max-w-md min-w-0 flex-col gap-1">
      <h1 className="text-xl font-medium">{route.title}</h1>
      <p className="text-muted-foreground">{route.description}</p>
      <p className="mt-6 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        <Kbd>⌘[</Kbd>
        <Kbd>⌘]</Kbd>
        <span>back and forward,</span>
        <Kbd>⌘B</Kbd>
        <span>sidebar,</span>
        <Kbd>d</Kbd>
        <span>dark mode</span>
      </p>
    </div>
  )
}
