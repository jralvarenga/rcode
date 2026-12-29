import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Textarea } from "@repo/ui/components/textarea"
import { useState } from "react"
import { newThemeId, putTheme } from "@/lib/appearance/store"
import { importTheme } from "@/lib/appearance/themes"
import { showError } from "@/lib/errors"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Takes a theme someone shared as JSON, adds it and chooses it. */
export function ImportThemeDialog({ open, onOpenChange }: Props) {
  const [text, setText] = useState("")

  function add(): void {
    const result = importTheme(text)
    if ("error" in result) {
      showError(result.error, "Couldn’t import the theme", {
        id: "theme-import",
      })
      return
    }
    putTheme(newThemeId(), result.theme)
    setText("")
    onOpenChange(false)
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import a theme</DialogTitle>
          <DialogDescription>
            Paste the JSON of a theme, as Copy as JSON writes it.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          aria-label="Theme JSON"
          className="h-48 scroll-fade font-mono text-xs"
          onChange={(event) => setText(event.target.value)}
          placeholder={
            '{\n  "name": "…",\n  "light": { … },\n  "dark": { … }\n}'
          }
          spellCheck={false}
          value={text}
        />
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} variant="ghost">
            Cancel
          </Button>
          <Button disabled={!text.trim()} onClick={add}>
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
