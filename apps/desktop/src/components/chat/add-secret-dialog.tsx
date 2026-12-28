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
import { LockKeyhole } from "lucide-react"
import { type FormEvent, useId, useState } from "react"

import { showError } from "@/lib/errors"
import { detectSecret, nameProblem } from "@/lib/secrets/detect"
import {
  isOnePasswordReference,
  useOnePassword,
} from "@/lib/secrets/one-password"
import { addPastedSecrets, pastedSecrets } from "@/lib/secrets/pasted"

interface Props {
  draftId: string
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Adds a key to the message from the composer's plus menu, by its value or,
 * with an account in Settings, by its 1Password reference.
 */
export function AddSecretDialog({ draftId, isOpen, onOpenChange }: Props) {
  const account = useOnePassword((state) => state.account)
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [usesOnePassword, setUsesOnePassword] = useState(false)
  const id = useId()
  const isReference = Boolean(account) && usesOnePassword
  const given = value.trim()
  const canAdd =
    Boolean(name.trim()) &&
    (isReference ? isOnePasswordReference(given) : Boolean(given))

  function changeOpen(open: boolean): void {
    onOpenChange(open)
    if (open) return
    setName("")
    setValue("")
    setUsesOnePassword(false)
  }

  /** Guesses the name from a value shaped like a known key. */
  function changeValue(next: string): void {
    setValue(next)
    if (name || isReference) return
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
      isReference
        ? { name: name.trim(), reference: given }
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
              {isReference ? "1Password reference" : "Value"}
            </label>
            <Input
              autoComplete="off"
              className="font-mono"
              id={`${id}-value`}
              onChange={(event) => changeValue(event.target.value)}
              placeholder={isReference ? "op://vault/item/field" : undefined}
              spellCheck={false}
              type={isReference ? "text" : "password"}
              value={value}
            />
            {account && (
              <Button
                className="self-start text-muted-foreground"
                onClick={() => {
                  setUsesOnePassword(!usesOnePassword)
                  setValue("")
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                <LockKeyhole />
                {isReference ? "Enter the value instead" : "Use 1Password"}
              </Button>
            )}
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
