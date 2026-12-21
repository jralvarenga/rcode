import { Button } from "@repo/ui/components/button"

const suggestions = [
  "Plan New Idea",
  "Multitask",
  "Review my changes",
  "Explain this repo",
]

interface Props {
  onSend: (suggestion: string) => void
}

/** Renders shadcn suggestion chips that submit their labels as prompts. */
export function ChatSuggestions({ onSend }: Props) {
  return (
    <section
      aria-label="Suggested prompts"
      className="mt-2.5 flex scrollbar-none gap-2 overflow-x-auto overscroll-x-contain scroll-fade-x px-1 py-1 [view-transition-name:chat-suggestions]"
    >
      {suggestions.map((suggestion) => (
        <Button
          className="h-7 shrink-0 rounded-full bg-transparent px-3 font-normal text-muted-foreground dark:bg-transparent"
          key={suggestion}
          onClick={() => onSend(suggestion)}
          size="sm"
          variant="outline"
        >
          {suggestion}
        </Button>
      ))}
    </section>
  )
}
