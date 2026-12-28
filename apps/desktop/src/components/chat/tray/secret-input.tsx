import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Eye, EyeOff } from "lucide-react"
import { useId, useState } from "react"

import type { SecretField } from "@/models/secret"

interface Props {
  field: SecretField
  value: string
  /** Whether the card's title says what it is already. */
  hidesLabel: boolean
  isDisabled: boolean
  /** The id of what says where the value goes. */
  describedBy: string
  onChange: (value: string) => void
}

/** One value of a secret card, hidden unless it's shown on purpose. */
export function SecretInput({
  field,
  value,
  hidesLabel,
  isDisabled,
  describedBy,
  onChange,
}: Props) {
  const { label, placeholder, isVisible = false, isOptional } = field
  const [isShown, setShown] = useState(false)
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
      <InputGroup>
        <InputGroupInput
          aria-describedby={describedBy}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="font-mono placeholder:font-sans"
          disabled={isDisabled}
          id={id}
          onChange={({ target }) => onChange(target.value)}
          placeholder={
            placeholder ?? (hidesLabel ? "Paste it here" : undefined)
          }
          spellCheck={false}
          type={isVisible || isShown ? "text" : "password"}
          value={value}
        />
        {!isVisible && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              aria-label={isShown ? `Hide ${label}` : `Show ${label}`}
              disabled={isDisabled}
              onClick={() => setShown(!isShown)}
              // Keeps the cursor in the input.
              onMouseDown={(event) => event.preventDefault()}
              size="icon-xs"
            >
              {isShown ? <EyeOff /> : <Eye />}
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  )
}
