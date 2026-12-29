import { InputGroupButton } from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { Check, RefreshCw, TriangleAlert } from "lucide-react"

import { checkReference } from "@/lib/secrets/one-password"

interface Props {
  account: string
  reference: string
  /** What the key is, for screen readers. */
  label: string
}

/**
 * Reads a reference to see that it's right, before anything needs it. Its
 * `key` has the reference, so another one starts unchecked.
 */
export function CheckReference({ account, reference, label }: Props) {
  const check = useMutation({
    mutationFn: () => checkReference({ account, reference }),
    meta: { errorTitle: "Couldn’t read it from 1Password" },
  })
  const text = check.isPending
    ? "Checking"
    : check.isSuccess
      ? "1Password has it"
      : check.isError
        ? "Couldn’t be read. Check again"
        : "Check it"

  return (
    <InputGroupButton
      aria-label={`${text}: ${label}`}
      disabled={check.isPending}
      onClick={() => check.mutate()}
      size="icon-xs"
      title={text}
    >
      {check.isPending ? (
        <Spinner />
      ) : check.isSuccess ? (
        <Check className="text-success" />
      ) : check.isError ? (
        <TriangleAlert className="text-warning" />
      ) : (
        <RefreshCw />
      )}
    </InputGroupButton>
  )
}
