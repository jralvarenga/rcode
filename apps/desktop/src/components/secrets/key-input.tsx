import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { cn } from "@repo/ui/lib/utils"
import { Eye, EyeOff } from "lucide-react"
import { useState } from "react"

import { CheckReference } from "@/components/secrets/check-reference"
import { SourceSelect } from "@/components/secrets/source-select"
import { isKeyReference, REFERENCE_EXAMPLE } from "@/lib/secrets/one-password"

interface Props {
  id?: string
  /** What the key is, for screen readers. */
  label: string
  /** What is typed: the key, or its reference when there is an `account`. */
  value: string
  account: string | null
  /** Whether it's shown as it's typed, as one that isn't a secret. */
  isVisible?: boolean
  /** Whether it can only be typed, as one of several values of a card. */
  isTypedOnly?: boolean
  isDisabled?: boolean
  placeholder?: string
  /** What a reference looks like here, when it has a word before it. */
  referencePlaceholder?: string
  describedBy?: string
  className?: string
  inputClassName?: string
  onChange: (value: string) => void
  /** The text is dropped, since a key is no reference nor the other way. */
  onAccountChange: (account: string | null) => void
}

/** A key that is typed, hidden unless it's shown, or read from 1Password. */
export function KeyInput({
  id,
  label,
  value,
  account,
  isVisible = false,
  isTypedOnly = false,
  isDisabled,
  placeholder,
  referencePlaceholder = REFERENCE_EXAMPLE,
  describedBy,
  className,
  inputClassName,
  onChange,
  onAccountChange,
}: Props) {
  const [isShown, setShown] = useState(false)
  const reference = value.trim()
  const isHidden = !account && !isVisible && !isShown

  return (
    <InputGroup className={className}>
      {!isTypedOnly && (
        <InputGroupAddon className="pl-1 empty:hidden has-[>button]:ml-0">
          <SourceSelect
            account={account}
            isDisabled={isDisabled}
            label={label}
            onChange={onAccountChange}
          />
        </InputGroupAddon>
      )}
      <InputGroupInput
        aria-describedby={describedBy}
        aria-label={id ? undefined : label}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className={cn("font-mono placeholder:font-sans", inputClassName)}
        disabled={isDisabled}
        id={id}
        onChange={({ target }) => onChange(target.value)}
        placeholder={account ? referencePlaceholder : placeholder}
        spellCheck={false}
        type={isHidden ? "password" : "text"}
        value={value}
      />
      {account && isKeyReference(reference) && (
        <InputGroupAddon align="inline-end">
          <CheckReference
            account={account}
            key={`${account} ${reference}`}
            label={label}
            reference={reference}
          />
        </InputGroupAddon>
      )}
      {!account && !isVisible && value && (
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
  )
}
