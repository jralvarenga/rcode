import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@repo/ui/components/select"
import { cn } from "@repo/ui/lib/utils"
import { TextCursorInput } from "lucide-react"

import { OnePasswordLogo } from "@/components/one-password-logo"
import { useOnePassword } from "@/lib/secrets/one-password"

interface Props {
  /** The 1Password account a key is read from, or `null` when it's typed. */
  account: string | null
  /** What the key is, for screen readers. */
  label: string
  isDisabled?: boolean
  onChange: (account: string | null) => void
}

const TYPED = "typed"

/**
 * Picks whether a key is typed or read from 1Password, as in T3 Code. It's
 * only there once an account is turned on in Settings.
 */
export function SourceSelect({ account, label, isDisabled, onChange }: Props) {
  const accounts = useOnePassword((state) => state.accounts)
  const isKnown = !account || accounts.some(({ id }) => id === account)
  if (!accounts.length && !account) return null

  return (
    <Select
      disabled={isDisabled}
      onValueChange={(value) => onChange(value === TYPED ? null : value)}
      value={account ?? TYPED}
    >
      <SelectTrigger
        aria-label={`Source of ${label}`}
        className={cn(
          "h-7 gap-0.5 rounded-sm border-0 px-1.5 text-foreground shadow-none hover:bg-muted dark:bg-transparent",
          "[&>svg:last-child]:size-3"
        )}
        size="sm"
        title={account ? "Read from 1Password" : "Typed here"}
      >
        {account ? <OnePasswordLogo /> : <TextCursorInput />}
      </SelectTrigger>
      <SelectContent
        align="start"
        alignItemWithTrigger={false}
        className="w-auto max-w-72"
      >
        <SelectItem value={TYPED}>
          <TextCursorInput /> Value
        </SelectItem>
        {accounts.map(({ id, label }) => (
          <SelectItem key={id} value={id}>
            <OnePasswordLogo /> <span className="truncate">{label}</span>
          </SelectItem>
        ))}
        {!isKnown && account && (
          <SelectItem value={account}>
            <OnePasswordLogo /> An account that is off
          </SelectItem>
        )}
      </SelectContent>
    </Select>
  )
}
