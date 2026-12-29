import { Kbd } from "@repo/ui/components/kbd"

import { useShortcutLabels } from "@/hooks/shortcuts/use-shortcut"

interface Props {
  title: string
  description: string
}

/** Stand-in for a page until the real one exists. */
export function RoutePlaceholder({ title, description }: Props) {
  const [back, forward, sidebar, settings, mode] = useShortcutLabels([
    "history.back",
    "history.forward",
    "sidebar.toggle",
    "settings.open",
    "appearance.toggleMode",
  ])
  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-auto p-6">
      <div className="flex max-w-md min-w-0 flex-col gap-1">
        <h1 className="text-xl font-medium">{title}</h1>
        <p className="text-muted-foreground">{description}</p>
        <p className="mt-6 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          {back ? <Kbd>{back}</Kbd> : null}
          {forward ? <Kbd>{forward}</Kbd> : null}
          <span>back and forward,</span>
          {sidebar ? <Kbd>{sidebar}</Kbd> : null}
          <span>sidebar,</span>
          {settings ? <Kbd>{settings}</Kbd> : null}
          <span>settings,</span>
          {mode ? <Kbd>{mode}</Kbd> : null}
          <span>dark mode</span>
        </p>
      </div>
    </div>
  )
}
