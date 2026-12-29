import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { useId, useState } from "react"

import { type Color, colorSchema } from "@/lib/appearance/colors"

interface Props {
  label: string
  value: Color
  onChange: (color: Color) => void
}

/**
 * One of a theme's colors: the system's color picker in a swatch, and its
 * `#rrggbb` to type. Only a whole color is passed on.
 */
export function ColorField({ label, value, onChange }: Props) {
  const id = useId()
  const [draft, setDraft] = useState(value)
  const [last, setLast] = useState(value)
  // A change from the picker, or from elsewhere, replaces what was typed.
  if (value !== last) {
    setLast(value)
    setDraft(value)
  }
  const isValid = colorSchema.safeParse(draft).success

  function type(text: string): void {
    const next = text.startsWith("#") ? text : `#${text}`
    setDraft(next)
    const parsed = colorSchema.safeParse(next)
    if (parsed.success && parsed.data !== value) onChange(parsed.data)
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <label className="min-w-0 flex-1 truncate" htmlFor={id}>
        {label}
      </label>
      <InputGroup className="w-36">
        <InputGroupAddon>
          <input
            aria-label={`${label}, from the color picker`}
            className="size-5 cursor-pointer rounded-sm border bg-transparent p-0 [&::-webkit-color-swatch]:rounded-[3px] [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
            onChange={(event) => type(event.target.value)}
            type="color"
            value={value}
          />
        </InputGroupAddon>
        <InputGroupInput
          aria-invalid={!isValid}
          autoComplete="off"
          className="font-mono"
          id={id}
          maxLength={7}
          onBlur={() => setDraft(value)}
          onChange={(event) => type(event.target.value.trim())}
          spellCheck={false}
          value={draft}
        />
      </InputGroup>
    </div>
  )
}
