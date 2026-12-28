import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { Eye, EyeOff, KeyRound, Trash2 } from "lucide-react"
import { useId, useState } from "react"

import { OnePasswordLogo } from "@/components/one-password-logo"
import { showError } from "@/lib/errors"
import { nameProblem } from "@/lib/secrets/detect"
import {
  type PastedSecret,
  removePastedSecret,
  renamePastedSecret,
} from "@/lib/secrets/pasted"

interface Props {
  draftId: string
  secret: PastedSecret
  /** The other keys' names, which this one can't take. */
  taken: string[]
  /** Puts the line it came from in the message, as it was. */
  onPasteAsIs: (line: string) => void
}

const problems = {
  invalid: "Use letters, digits and _, starting with a letter or _.",
  taken: "Another key in this message has that name.",
}

/**
 * A key held out of the message, above its text. It can be renamed, shown,
 * removed, or pasted as it is after all.
 */
export function SecretChip({ draftId, secret, taken, onPasteAsIs }: Props) {
  const { id, name, value, reference, line } = secret
  const [isOpen, setOpen] = useState(false)
  const [isShown, setShown] = useState(false)
  const [isConfirming, setConfirming] = useState(false)
  const [draftName, setDraftName] = useState(name)
  const inputId = useId()

  /** Keeps a valid new name, or says why it can't be one. */
  function rename(): void {
    const next = draftName.trim()
    if (next === name) return
    const problem = nameProblem(next, taken)
    if (problem) {
      showError(problems[problem])
      setDraftName(name)
      return
    }
    renamePastedSecret(draftId, id, next)
  }

  function changeOpen(open: boolean): void {
    setOpen(open)
    if (open) {
      setDraftName(name)
      return
    }
    rename()
    setShown(false)
  }

  return (
    <>
      <Popover onOpenChange={changeOpen} open={isOpen}>
        <PopoverTrigger
          render={
            <Button
              aria-label={`Key ${name}, kept out of the message`}
              className="h-7 max-w-56 gap-1.5 rounded-lg bg-background px-2 font-mono text-xs"
              size="xs"
              type="button"
              variant="outline"
            />
          }
        >
          {reference ? (
            <OnePasswordLogo className="size-3.5" />
          ) : (
            <KeyRound className="text-warning" />
          )}
          <span className="truncate">{name}</span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 gap-3">
          <PopoverHeader>
            <PopoverTitle>Kept out of the message</PopoverTitle>
            <PopoverDescription>
              {reference
                ? "Read from 1Password when you send, and saved to a private file. The agent gets its path."
                : "Saved to a private file when you send. The agent gets its path, never the key."}
            </PopoverDescription>
          </PopoverHeader>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor={inputId}>
              Name
            </label>
            <Input
              autoComplete="off"
              className="font-mono"
              id={inputId}
              onBlur={rename}
              onChange={(event) => setDraftName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                rename()
              }}
              spellCheck={false}
              value={draftName}
            />
          </div>
          <div className="flex items-center gap-1.5 rounded-md bg-muted px-2 py-1.5">
            <code className="min-w-0 flex-1 truncate text-xs">
              {reference ?? (isShown ? value : "•".repeat(16))}
            </code>
            {!reference && (
              <Button
                aria-label={isShown ? "Hide the key" : "Show the key"}
                onClick={() => setShown(!isShown)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                {isShown ? <EyeOff /> : <Eye />}
              </Button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            {line ? (
              <Button
                onClick={() => {
                  setOpen(false)
                  setConfirming(true)
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                Paste as is
              </Button>
            ) : (
              <span />
            )}
            <Button
              onClick={() => removePastedSecret(draftId, id)}
              size="xs"
              type="button"
              variant="ghost"
            >
              <Trash2 />
              Remove
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <AlertDialog onOpenChange={setConfirming} open={isConfirming}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Paste the key in the message?</AlertDialogTitle>
            <AlertDialogDescription>
              The agent and its provider read it, and it stays in this chat’s
              history on this computer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it out</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false)
                removePastedSecret(draftId, id)
                if (line) onPasteAsIs(line)
              }}
              variant="destructive"
            >
              Paste as is
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
