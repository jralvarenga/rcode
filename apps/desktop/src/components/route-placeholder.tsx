import { Kbd } from "@repo/ui/components/kbd"

interface Props {
  title: string
  description: string
}

/** Stand-in for a page until the real one exists. */
export function RoutePlaceholder({ title, description }: Props) {
  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-auto p-6">
      <div className="flex max-w-md min-w-0 flex-col gap-1">
        <h1 className="text-xl font-medium">{title}</h1>
        <p className="text-muted-foreground">{description}</p>
        <p className="mt-6 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          <Kbd>⌘[</Kbd>
          <Kbd>⌘]</Kbd>
          <span>back and forward,</span>
          <Kbd>⌘B</Kbd>
          <span>sidebar,</span>
          <Kbd>⌘,</Kbd>
          <span>settings,</span>
          <Kbd>d</Kbd>
          <span>dark mode</span>
        </p>
      </div>
    </div>
  )
}
