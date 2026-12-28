import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { TabsContent } from "@repo/ui/components/tabs"
import { type FormEvent, useId, useState } from "react"

import { Panel } from "@/components/settings/connection/panel"
import { showError } from "@/lib/errors"
import {
  setOnePasswordAccount,
  useOnePassword,
} from "@/lib/secrets/one-password"

/**
 * The 1Password account a secret card reads `op://` references with
 * (FR-AG-7). It stays on this computer.
 */
export function OnePasswordPanel() {
  const account = useOnePassword((state) => state.account)
  const [typed, setTyped] = useState(account ?? "")
  const id = useId()
  const isChanged = typed.trim() !== (account ?? "")

  function save(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    try {
      setOnePasswordAccount(typed)
    } catch (error) {
      showError(error, "Couldn’t set the 1Password account")
    }
  }

  return (
    <TabsContent value="1password">
      <Panel
        name="1Password"
        title={account ? "1Password account" : "Use 1Password"}
        description="When an agent asks for a key, give a reference like op://vault/item/field instead of the value. rcode reads it once with 1Password’s CLI, op, on this computer, and the value never enters the chat."
        message="The account stays on this computer, and isn’t synced with your settings."
        status={account ? `Using ${account}` : "No account set"}
        step={account ?? "none"}
      >
        <form className="flex max-w-md flex-col gap-2" onSubmit={save}>
          <label className="text-sm font-medium" htmlFor={id}>
            Account
          </label>
          <div className="flex gap-2">
            <Input
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              id={id}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="my.1password.com"
              spellCheck={false}
              value={typed}
            />
            <Button disabled={!isChanged} type="submit" variant="outline">
              {typed.trim() || !account ? "Save" : "Clear"}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Its shorthand, sign-in address or ID, as{" "}
            <code className="font-mono">op account list</code> shows it.
          </p>
        </form>
      </Panel>
    </TabsContent>
  )
}
