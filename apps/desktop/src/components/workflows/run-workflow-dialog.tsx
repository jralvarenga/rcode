import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Textarea } from "@repo/ui/components/textarea"
import { type FormEvent, useId, useState } from "react"

import type { Workflow } from "@/models/workflow"

interface Props {
  workflow: Workflow
  open: boolean
  isPending: boolean
  onOpenChange: (open: boolean) => void
  onRun: (input: string) => void
}

/** Asks what a workflow whose steps use an input is started with. */
export function RunWorkflowDialog({
  workflow,
  open,
  isPending,
  onOpenChange,
  onRun,
}: Props) {
  const id = useId()
  const [input, setInput] = useState("")

  function submit(event: FormEvent): void {
    event.preventDefault()
    if ((workflow.script || input.trim()) && !isPending) onRun(input.trim())
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent initialFocus={`#${CSS.escape(id)}`}>
        <form className="flex min-w-0 flex-col gap-5" onSubmit={submit}>
          <header className="flex flex-col gap-1.5">
            <DialogTitle className="wrap-anywhere">
              Run “{workflow.title}”
            </DialogTitle>
            <DialogDescription>
              {workflow.script
                ? "You can give the script an input."
                : "Its steps use what you write here."}
            </DialogDescription>
          </header>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor={id}>
              Input
            </label>
            <Textarea
              className="max-h-60 min-h-20"
              id={id}
              maxLength={100_000}
              onChange={(event) => setInput(event.target.value)}
              value={input}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={(!workflow.script && !input.trim()) || isPending}
              type="submit"
            >
              Run
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
