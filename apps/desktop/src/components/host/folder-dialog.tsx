import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"

import {
  answerFolder,
  checkFolder,
  useFolderQuestion,
} from "@/lib/host/ask-folder"
import { useHost } from "@/lib/host/host"

/** Asks for a folder of the computer whose chats this window shows. */
export function FolderDialog() {
  const question = useFolderQuestion((state) => state.question)
  const computer = useHost((state) => state.computer)
  const [path, setPath] = useState("")
  const check = useMutation({
    mutationFn: checkFolder,
    meta: { errorTitle: "Couldn’t open the folder" },
  })

  function close(folder?: string): void {
    answerFolder(folder)
    setPath("")
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) close()
      }}
      open={question !== undefined}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <form
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            // React passes it on to the form that asked, which isn't done.
            event.stopPropagation()
            check.mutate(path, { onSuccess: close })
          }}
        >
          <div className="flex flex-col gap-1.5">
            <DialogTitle>{question?.title ?? "Open folder"}</DialogTitle>
            <DialogDescription>
              Type its path on {computer?.name ?? "that computer"}. A{" "}
              <code className="font-mono">~</code> is the home folder there.
            </DialogDescription>
          </div>
          <Input
            aria-label="Folder path"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            autoFocus
            className="font-mono"
            onChange={(event) => setPath(event.target.value)}
            placeholder="~/code/project"
            spellCheck={false}
            value={path}
          />
          <div className="flex justify-end gap-2">
            <Button onClick={() => close()} type="button" variant="ghost">
              Cancel
            </Button>
            <Button disabled={!path.trim() || check.isPending} type="submit">
              {check.isPending && <Spinner />}
              Open
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
