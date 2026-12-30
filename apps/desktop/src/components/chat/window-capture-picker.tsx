import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { useEffect, useState } from "react"

import { showError } from "@/lib/errors"
import {
  type CaptureChoice,
  captureChosen,
  listCaptureWindows,
  openCaptureSettings,
  useCapturePicker,
} from "@/lib/window-capture/capture"

export function WindowCapturePicker() {
  const open = useCapturePicker((state) => state.destination !== undefined)
  return open ? <OpenPicker /> : null
}

function dismiss() {
  useCapturePicker.setState({ destination: undefined })
}

function OpenPicker() {
  const [windows, setWindows] = useState<CaptureChoice[]>()
  const [query, setQuery] = useState("")
  const found = windows?.filter(({ app, title }) =>
    `${app} ${title}`.toLowerCase().includes(query.trim().toLowerCase())
  )

  useEffect(() => {
    let live = true
    listCaptureWindows()
      .then((value) => {
        if (live) setWindows(value)
      })
      .catch((error: unknown) => {
        if (!live) return
        dismiss()
        showError(error, "Couldn’t list windows", {
          action: String(error).includes("Screen Recording")
            ? {
                label: "Open System Settings",
                onAction: () => openCaptureSettings("screen"),
              }
            : undefined,
        })
      })
    return () => {
      live = false
    }
  }, [])

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss()
      }}
    >
      <DialogContent>
        <DialogHeader className="pr-8">
          <DialogTitle>Capture a window</DialogTitle>
          <DialogDescription>
            Choose a window to attach to your draft.
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label="Find a window"
          autoComplete="off"
          placeholder="Find a window"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="max-h-72 scroll-fade overflow-y-auto">
          {found?.map((choice) => (
            <Button
              className="h-auto w-full flex-col items-start gap-0 overflow-hidden px-3 py-2 text-left"
              key={choice.id}
              onClick={() => captureChosen(choice)}
              variant="ghost"
            >
              <span className="w-full truncate">
                {choice.title || choice.app}
              </span>
              {choice.title && (
                <span className="w-full truncate text-xs text-muted-foreground">
                  {choice.app}
                </span>
              )}
            </Button>
          ))}
          {found?.length === 0 && (
            <p className="text-sm text-muted-foreground">No windows found.</p>
          )}
          {!found && (
            <p role="status" className="text-sm text-muted-foreground">
              Finding windows…
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
