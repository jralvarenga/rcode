import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import { Input } from "@repo/ui/components/input"
import { Plus, X } from "lucide-react"
import { useId } from "react"

import { KeyInput } from "@/components/secrets/key-input"
import { type FieldDraft, newField } from "@/lib/mcp/draft"
import { REFERENCE_EXAMPLE } from "@/lib/secrets/one-password"

interface Props {
  /** What the rows are, headers or environment variables. */
  kind: "header" | "variable"
  fields: readonly FieldDraft[]
  /** The ones an agent's config has a value for, which rcode didn't copy. */
  toEnter: readonly string[]
  onChange: (fields: FieldDraft[]) => void
}

const texts = {
  header: { title: "Headers", add: "Add header", example: "Authorization" },
  variable: {
    title: "Environment variables",
    add: "Add variable",
    example: "API_KEY",
  },
} as const

/** The headers or variables of a server. A saved secret is never shown. */
export function FieldRows({ kind, fields, toEnter, onChange }: Props) {
  const id = useId()
  const { title, add, example } = texts[kind]

  function change(at: string, patch: Partial<FieldDraft>): void {
    onChange(
      fields.map((field) => (field.id === at ? { ...field, ...patch } : field))
    )
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <legend className="float-left font-medium">{title}</legend>
        <Button
          onClick={() => onChange([...fields, newField()])}
          size="xs"
          type="button"
          variant="outline"
        >
          <Plus />
          {add}
        </Button>
      </div>
      {fields.map((field) => {
        // It turns into plain text only once its value is typed again.
        const isKept = Boolean(field.savedAs) && !field.value
        const name = field.name || `this ${kind}`
        return (
          <div className="flex items-center gap-2" key={field.id}>
            <Input
              aria-label={`Name of ${name}`}
              autoComplete="off"
              className="w-44 shrink-0 font-mono md:text-xs"
              onChange={({ target }) =>
                change(field.id, { name: target.value })
              }
              placeholder={example}
              spellCheck={false}
              value={field.name}
            />
            <KeyInput
              account={field.account}
              className="flex-1"
              inputClassName="md:text-xs"
              isVisible={!field.isSecret}
              label={`Value of ${name}`}
              onAccountChange={(account) =>
                change(field.id, {
                  account,
                  ...((!account || !field.account) && { value: "" }),
                  isSecret: true,
                })
              }
              onChange={(value) => change(field.id, { value })}
              placeholder={
                isKept
                  ? "Saved. Type to replace it"
                  : toEnter.includes(field.name)
                    ? "Enter its value again"
                    : "Value"
              }
              referencePlaceholder={
                field.name.toLowerCase() === "authorization"
                  ? `Bearer ${REFERENCE_EXAMPLE}`
                  : undefined
              }
              value={field.value}
            />
            {/* What comes from 1Password always is. */}
            {!field.account && (
              <span className="flex shrink-0 items-center gap-2">
                <Checkbox
                  checked={field.isSecret}
                  disabled={isKept}
                  id={`${id}-${field.id}`}
                  onCheckedChange={(checked) =>
                    change(field.id, { isSecret: checked === true })
                  }
                />
                <label htmlFor={`${id}-${field.id}`}>Secret</label>
              </span>
            )}
            <Button
              aria-label={`Remove ${name}`}
              className="text-muted-foreground"
              onClick={() => onChange(fields.filter((one) => one !== field))}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <X />
            </Button>
          </div>
        )
      })}
      <p className="text-xs text-muted-foreground">
        Write <code className="font-mono">$&#123;NAME&#125;</code> to read a
        value from your shell instead of saving it here.
      </p>
    </fieldset>
  )
}
