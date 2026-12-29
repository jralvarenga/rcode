import { useId } from "react"

import { KeyInput } from "@/components/secrets/key-input"
import type { SecretField } from "@/models/secret"

interface Props {
  field: SecretField
  value: string
  account: string | null
  /** Whether it can come from 1Password, as the only value of a card. */
  canPickSource: boolean
  /** Whether the card's title says what it is already. */
  hidesLabel: boolean
  isDisabled: boolean
  /** The id of what says where the value goes. */
  describedBy: string
  onChange: (value: string) => void
  onAccountChange: (account: string | null) => void
}

/** One value of a secret card. */
export function SecretInput({
  field,
  value,
  account,
  canPickSource,
  hidesLabel,
  isDisabled,
  describedBy,
  onChange,
  onAccountChange,
}: Props) {
  const { label, placeholder, isVisible, isOptional } = field
  const id = useId()

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        className={
          hidesLabel ? "sr-only" : "text-xs font-medium text-muted-foreground"
        }
        htmlFor={id}
      >
        {label}
        {isOptional && " (optional)"}
      </label>
      <KeyInput
        account={account}
        describedBy={describedBy}
        id={id}
        isDisabled={isDisabled}
        isTypedOnly={!canPickSource}
        isVisible={isVisible}
        label={label}
        onAccountChange={onAccountChange}
        onChange={onChange}
        placeholder={placeholder ?? (hidesLabel ? "Paste it here" : undefined)}
        value={value}
      />
    </div>
  )
}
