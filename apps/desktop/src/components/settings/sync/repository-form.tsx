import { Button } from "@repo/ui/components/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { type FormEvent, type ReactNode, useId, useState } from "react"

interface Props {
  label: string
  /** What the field starts with. */
  initial?: string
  placeholder: string
  /** Shown in the field, before what is typed. */
  prefix?: string
  detail: string
  submitLabel: string
  isPending: boolean
  onSubmit: (value: string) => void
  /** Other buttons, after the main one. */
  actions?: ReactNode
}

/** A field that names a repository, and the button that uses it. */
export function RepositoryForm({
  label,
  initial = "",
  placeholder,
  prefix,
  detail,
  submitLabel,
  isPending,
  onSubmit,
  actions,
}: Props) {
  const id = useId()
  const [value, setValue] = useState(initial)
  const isReady = Boolean(value.trim())

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (isReady && !isPending) onSubmit(value.trim())
  }

  return (
    <form className="flex flex-col gap-2" noValidate onSubmit={submit}>
      <div className="flex gap-2">
        <InputGroup className="flex-1">
          {prefix && (
            <InputGroupAddon>
              <InputGroupText className="font-mono text-xs">
                {prefix}
              </InputGroupText>
            </InputGroupAddon>
          )}
          <InputGroupInput
            aria-describedby={`${id}-detail`}
            aria-label={label}
            autoCapitalize="off"
            autoComplete="off"
            className={
              prefix ? "pl-0.5! font-mono md:text-xs" : "font-mono md:text-xs"
            }
            onChange={({ target }) => setValue(target.value)}
            placeholder={placeholder}
            readOnly={isPending}
            spellCheck={false}
            value={value}
          />
        </InputGroup>
        <Button disabled={!isReady || isPending} type="submit">
          {isPending && <Spinner />}
          {submitLabel}
        </Button>
        {actions}
      </div>
      <p className="text-xs text-muted-foreground" id={`${id}-detail`}>
        {detail}
      </p>
    </form>
  )
}
