import { Button } from "@repo/ui/components/button"
import { LoaderCircle } from "lucide-react"
import { useEffect, useRef } from "react"

interface Props {
  isPending: boolean
  isDisabled: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Asks once, in the account's own row, before signing out. */
export function SignOutConfirm({
  isPending,
  isDisabled,
  onCancel,
  onConfirm,
}: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  // The menu that opened this hands focus back to a button that is gone, so
  // wait for it to finish closing.
  useEffect(() => {
    const frame = requestAnimationFrame(() => cancelRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div className="flex shrink-0 gap-1.5">
      <Button
        ref={cancelRef}
        size="sm"
        variant="ghost"
        disabled={isDisabled}
        onClick={onCancel}
      >
        Cancel
      </Button>
      <Button
        size="sm"
        variant="destructive"
        disabled={isDisabled}
        onClick={onConfirm}
      >
        {isPending ? (
          <LoaderCircle
            aria-hidden="true"
            className="motion-safe:animate-spin"
          />
        ) : null}
        Sign out
      </Button>
    </div>
  )
}
