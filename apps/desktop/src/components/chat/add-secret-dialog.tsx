import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { type FormEvent, useId, useState } from "react"

import { KeyInput } from "@/components/secrets/key-input"
import { showError } from "@/lib/errors"
import { detectSecret, nameProblem } from "@/lib/secrets/detect"
import { isOnePasswordReference } from "@/lib/secrets/one-password"
import { addPastedSecrets, pastedSecrets } from "@/lib/secrets/pasted"

interface Props {
  draftId: string
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Adds a key to the message from the composer's plus menu, typed or read from
 * 1Password.
 */
export function AddSecretDialog({ draftId, isOpen, onOpenChange }: Props) {
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [account, setAccount] = useState<string | null>(null)
  const id = useId()
  const given = value.trim()
  const canAdd =
    Boolean(name.trim()) &&
    (account ? isOnePasswordReference(given) : Boolean(given))

  function changeOpen(open: boolean): void {
    onOpenChange(open)
    if (open) return
    setName("")
    setValue("")
    setAccount(null)
  }

  /** Guesses the name from a value shaped like a known key. */
  function changeValue(next: string): void {
    setValue(next)
    if (name || account) return
    const found = detectSecret(next)
    if (found) setName(found.name)
  }

  function add(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (!canAdd) return
    const taken = pastedSecrets(draftId).map((secret) => secret.name)
    const problem = nameProblem(name.trim(), taken)
    if (problem) {
      showError(
        problem === "taken"
          ? "Another key in this message has that name."
          : "Use letters, digits and _ for the name, starting with a letter or _."
      )
      return
    }
    addPastedSecrets(draftId, [
      account
        ? { name: name.trim(), reference: given, account }
        : { name: name.trim(), value: given },
    ])
    changeOpen(false)
  }

  return (
    <Dialog onOpenChange={changeOpen} open={isOpen}>
      <DialogContent className="sm:max-w-md">
        <form className="flex flex-col gap-4" onSubmit={add}>
          <DialogHeader>
            <DialogTitle>Add a secret</DialogTitle>
            <DialogDescription>
              It’s kept out of the message and saved to a private file when you
              send. The agent gets its path, for 24 hours.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor={`${id}-name`}>
              Name
            </label>
            <Input
              autoComplete="off"
              className="font-mono"
              id={`${id}-name`}
              onChange={(event) => setName(event.target.value)}
              placeholder="STRIPE_SECRET_KEY"
              spellCheck={false}
              value={name}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor={`${id}-value`}>
              {account ? "1Password reference" : "Value"}
            </label>
            <KeyInput
              account={account}
              id={`${id}-value`}
              label={name.trim() || "the secret"}
              onAccountChange={(next) => {
                if (!next || !account) setValue("")
                setAccount(next)
              }}
              onChange={changeValue}
              value={value}
            />
          </div>
          <DialogFooter>
            <Button
              onClick={() => changeOpen(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button disabled={!canAdd} type="submit">
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
