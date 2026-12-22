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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Kbd } from "@repo/ui/components/kbd"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { useRef, useState } from "react"

import { MarkdownEditor } from "@/components/projects/description/markdown-editor"
import {
  type Description,
  descriptionOptions,
  saveDescription,
} from "@/lib/projects/description"
import { projectPath } from "@/lib/projects/projects"
import { queryClient } from "@/lib/query-client"
import type { Project } from "@/models/project"

interface Props {
  project: Project
  /** The file as it was when the dialog opened. */
  description: Description
  onClose: () => void
}

/** Edits the Markdown file that describes a project. */
export function DescriptionDialog({ project, description, onClose }: Props) {
  // The file can change while it's edited here. Saving then says so.
  const [opened] = useState(description)
  const before = opened.text ?? ""
  const [text, setText] = useState(before)
  const [isAsking, setAsking] = useState(false)
  // A table keeps what is typed in a cell to itself until it's left.
  const [isInTable, setInTable] = useState(false)
  const latest = useRef(before)
  const isBusy = useRef(false)
  const isChanged = text !== before || isInTable
  const saving = useMutation({
    mutationFn: (text: string) =>
      saveDescription(project, opened.path, text, opened.text),
    onSuccess: onClose,
  })

  function change(next: string): void {
    latest.current = next
    setText(next)
    setInTable(false)
  }

  /** Runs with the final text, once the cell being written is left. */
  async function finish(run: (text: string) => void): Promise<void> {
    if (isBusy.current || saving.isPending) return
    isBusy.current = true
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    await new Promise((resolve) => setTimeout(resolve))
    isBusy.current = false
    setInTable(false)
    run(latest.current)
  }

  function save(): void {
    void finish((text) => {
      if (text === before) onClose()
      else saving.mutate(text)
    })
  }

  function close(): void {
    void finish((text) => {
      if (text === before) onClose()
      else setAsking(true)
    })
  }

  return (
    <Dialog onOpenChange={(next) => !next && close()} open>
      <DialogContent
        className="flex h-[min(56rem,calc(100svh-3rem))] max-w-[min(60rem,calc(100vw-3rem))] flex-col gap-0 rounded-2xl p-0 sm:max-w-[min(60rem,calc(100vw-3rem))]"
        onKeyDown={(event) => {
          if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return
          event.preventDefault()
          save()
        }}
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">
          Edit the description of {project.name}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Changes are saved to {opened.path}
        </DialogDescription>
        <MarkdownEditor
          onChange={change}
          onTableInput={() => setInTable(true)}
          value={before}
        />
        <footer className="flex shrink-0 items-center gap-2 border-t py-3 pr-3 pl-5">
          <div className="mr-auto min-w-0">
            {saving.error ? (
              <p className="wrap-anywhere text-destructive" role="alert">
                {saving.error.message}{" "}
                <button
                  className="font-medium underline underline-offset-4"
                  onClick={() => {
                    // What was written stays on the clipboard.
                    void navigator.clipboard.writeText(text).then(() => {
                      const { queryKey } = descriptionOptions(project)
                      void queryClient.invalidateQueries({ queryKey })
                      onClose()
                    })
                  }}
                  type="button"
                >
                  Copy my text and close
                </button>
              </p>
            ) : (
              <p className="flex items-center gap-2 text-muted-foreground">
                <span
                  className="truncate font-mono text-xs"
                  title={opened.path}
                >
                  {projectPath(project, opened.path)}
                </span>
                {isChanged && <span className="shrink-0">· Not saved yet</span>}
              </p>
            )}
          </div>
          <Button onClick={close} variant="ghost">
            {isChanged ? "Cancel" : "Close"}
          </Button>
          <Button disabled={!isChanged || saving.isPending} onClick={save}>
            {saving.isPending && <Spinner />}
            Save
            <Kbd className="bg-primary-foreground/15 text-primary-foreground">
              ⌘S
            </Kbd>
          </Button>
        </footer>
        <AlertDialog onOpenChange={setAsking} open={isAsking}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
              <AlertDialogDescription>
                What you changed in this description will be lost.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep editing</AlertDialogCancel>
              <AlertDialogAction onClick={onClose} variant="destructive">
                Discard
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}

export default DescriptionDialog
