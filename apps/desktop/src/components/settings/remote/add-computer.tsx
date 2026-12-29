import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { Link } from "lucide-react"
import { useState } from "react"

import { usePairComputer } from "@/hooks/computers/use-computers"

interface Props {
  isOpen: boolean
  onClose: () => void
}

/** Pairs with another computer by the link its rcode shows. */
export function AddComputer({ isOpen, onClose }: Props) {
  const [link, setLink] = useState("")
  const pair = usePairComputer()

  function close(): void {
    setLink("")
    onClose()
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) close()
      }}
      open={isOpen}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <form
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            pair.mutate(link, { onSuccess: close })
          }}
        >
          <div className="flex flex-col gap-1.5">
            <DialogTitle>Add a computer</DialogTitle>
            <DialogDescription>
              In rcode there, open Settings → Remote access and choose “Pair a
              computer”. On a server, run{" "}
              <code className="font-mono whitespace-nowrap text-foreground">
                rcode pair --computer
              </code>
              . Then paste its link here.
            </DialogDescription>
          </div>
          <InputGroup>
            <InputGroupAddon>
              <Link aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Pairing link"
              autoComplete="off"
              autoFocus
              onChange={(event) => setLink(event.target.value)}
              placeholder="http://100.64.0.2:3783/pair#token=…"
              spellCheck={false}
              value={link}
            />
          </InputGroup>
          <div className="flex justify-end gap-2">
            <Button onClick={close} type="button" variant="ghost">
              Cancel
            </Button>
            <Button disabled={!link.trim() || pair.isPending} type="submit">
              {pair.isPending && <Spinner />}
              Add
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
