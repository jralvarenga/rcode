import { Button } from "@repo/ui/components/button"

interface Props {
  name: string
  cli: string
  message: string
  onRetry: () => void
}

/** A connection's panel when rcode itself couldn't check its CLI. */
export function PanelError({ name, cli, message, onRetry }: Props) {
  return (
    <section aria-label={name} className="flex flex-col items-start gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Couldn’t check {cli}</h3>
        <p role="alert" className="text-destructive">
          {message}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </section>
  )
}
