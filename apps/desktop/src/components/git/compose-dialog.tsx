import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { cn } from "@repo/ui/lib/utils"
import { X } from "lucide-react"
import type { ReactNode } from "react"

import { hasModifier } from "@/lib/platform"

interface Props {
  open: boolean
  /** Keeps it open while something runs. */
  isBusy: boolean
  onClose: () => void
  title: string
  /** Read by screen readers, since the dialog shows the same in its parts. */
  description: string
  /** What the text is for, such as its branch, beside the title. */
  context?: ReactNode
  /** The column at the side. Without one, the dialog is narrow. */
  side?: ReactNode
  /** The start of the bottom bar. */
  tools?: ReactNode
  actions?: ReactNode
  onSubmit: () => void
  children: ReactNode
}

/**
 * Where a commit, a pull request or a new repository is written: the text as
 * a page, its details in a column at the side, and one bar for what to do.
 */
export function ComposeDialog({
  open,
  isBusy,
  onClose,
  title,
  description,
  context,
  side,
  tools,
  actions,
  onSubmit,
  children,
}: Props) {
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !isBusy) onClose()
      }}
      open={open}
    >
      <DialogContent
        className={cn(
          "block overflow-hidden rounded-2xl p-0 motion-reduce:animate-none",
          side ? "sm:max-w-[min(58rem,calc(100%-3rem))]" : "sm:max-w-md"
        )}
        // Its text comes with an autoFocus of its own when it's still loading.
        initialFocus="[data-compose-title]"
        showCloseButton={false}
      >
        <form
          className={cn(
            "flex max-h-[calc(100svh-3rem)] flex-col",
            side && "h-[38rem]"
          )}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !hasModifier(event)) return
            event.preventDefault()
            event.stopPropagation()
            onSubmit()
          }}
          onSubmit={(event) => {
            event.preventDefault()
            // Menus open in portals, whose events still come through here.
            if (event.target === event.currentTarget) onSubmit()
          }}
        >
          <header className="flex h-12 shrink-0 items-center gap-3 border-b pr-2.5 pl-5">
            <DialogTitle className="shrink-0">{title}</DialogTitle>
            <DialogDescription className="sr-only">
              {description}
            </DialogDescription>
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {context}
            </div>
            <DialogClose
              disabled={isBusy}
              render={<Button size="icon-sm" type="button" variant="ghost" />}
            >
              <X />
              <span className="sr-only">Close</span>
            </DialogClose>
          </header>
          {side ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto max-md:scroll-fade md:flex-row md:overflow-hidden">
              <div className="flex min-h-72 min-w-0 flex-1 flex-col md:min-h-0">
                {children}
              </div>
              <aside className="flex shrink-0 flex-col gap-5 border-t bg-muted/30 p-4 md:w-72 md:overflow-hidden md:border-t-0 md:border-l">
                {side}
              </aside>
            </div>
          ) : (
            children
          )}
          <footer className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-t py-2.5 pr-3 pl-3">
            <div className="mr-auto flex min-w-0 items-center">{tools}</div>
            {actions}
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
