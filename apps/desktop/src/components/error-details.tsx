import { Button } from "@repo/ui/components/button"

import { showError } from "@/lib/errors"

interface Props {
  message: string
  title: string
}

/** Shows the reason of an earlier failure again, once its toast is gone. */
export function ErrorDetails({ message, title }: Props) {
  return (
    <Button
      className="text-muted-foreground hover:text-foreground"
      onClick={() => showError(message, title)}
      size="xs"
      variant="ghost"
    >
      See why
    </Button>
  )
}
