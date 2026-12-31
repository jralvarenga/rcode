import { Button } from "@repo/ui/components/button"

interface Props {
  label: string
  /** The environment variable its CLI reads it from. */
  variable: string
  isBusy: boolean
  onRemove: () => void
}

/** An API key that is saved. Its value is never shown again. */
export function SavedKey({ label, variable, isBusy, onRemove }: Props) {
  return (
    <li className="flex items-center gap-3 rounded-lg bg-muted/50 py-1.5 pr-1.5 pl-3">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <code className="truncate font-mono text-xs text-muted-foreground">
        {variable}
      </code>
      <Button
        aria-label={`Remove the ${label}`}
        disabled={isBusy}
        onClick={onRemove}
        size="sm"
        variant="ghost"
      >
        Remove
      </Button>
    </li>
  )
}
