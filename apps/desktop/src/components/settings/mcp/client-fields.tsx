import { Checkbox } from "@repo/ui/components/checkbox"
import { Input } from "@repo/ui/components/input"
import { useId } from "react"

import { KeyInput } from "@/components/secrets/key-input"
import { FormField } from "@/components/settings/mcp/form-field"
import type { ServerDraft } from "@/lib/mcp/draft"

interface Props {
  draft: ServerDraft
  onChange: (patch: Partial<ServerDraft>) => void
}

/** The OAuth client of a server that doesn't let rcode register its own. */
export function ClientFields({ draft, onChange }: Props) {
  const id = useId()
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-3">
        <Checkbox
          aria-describedby={`${id}-detail`}
          checked={draft.hasClient}
          className="mt-1"
          id={id}
          onCheckedChange={(checked) =>
            onChange({ hasClient: checked === true })
          }
        />
        <label className="flex-1" htmlFor={id}>
          <span className="block font-medium">Use my own OAuth client</span>
          <span
            className="block text-xs text-muted-foreground"
            id={`${id}-detail`}
          >
            rcode registers itself when you sign in. Some servers, such as
            Google’s, only take a client you registered.
          </span>
        </label>
      </div>
      {draft.hasClient && (
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Client ID">
            {(ids) => (
              <Input
                {...ids}
                autoComplete="off"
                onChange={({ target }) => onChange({ clientId: target.value })}
                spellCheck={false}
                value={draft.clientId}
              />
            )}
          </FormField>
          <FormField label="Client secret">
            {(ids) => (
              <KeyInput
                account={draft.clientSecretAccount}
                id={ids.id}
                label="the client secret"
                onAccountChange={(clientSecretAccount) =>
                  onChange({
                    clientSecretAccount,
                    ...((!clientSecretAccount ||
                      !draft.clientSecretAccount) && { clientSecret: "" }),
                  })
                }
                onChange={(clientSecret) => onChange({ clientSecret })}
                placeholder={
                  draft.hasSavedSecret
                    ? "Saved. Type to replace it"
                    : "Only if it has one"
                }
                value={draft.clientSecret}
              />
            )}
          </FormField>
          <FormField
            detail="If it isn’t the server’s own address"
            label="Issuer"
          >
            {(ids) => (
              <Input
                {...ids}
                autoComplete="off"
                inputMode="url"
                onChange={({ target }) => onChange({ issuer: target.value })}
                placeholder="https://"
                spellCheck={false}
                value={draft.issuer}
              />
            )}
          </FormField>
          <FormField
            detail="If it isn’t at the issuer’s address"
            label="Token endpoint"
          >
            {(ids) => (
              <Input
                {...ids}
                autoComplete="off"
                inputMode="url"
                onChange={({ target }) =>
                  onChange({ tokenEndpoint: target.value })
                }
                placeholder="https://"
                spellCheck={false}
                value={draft.tokenEndpoint}
              />
            )}
          </FormField>
        </div>
      )}
    </div>
  )
}
