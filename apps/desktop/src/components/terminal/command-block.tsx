import { Button } from "@repo/ui/components/button"
import { Check, Copy } from "lucide-react"
import { useState } from "react"

import { showError } from "@/lib/errors"

/** A whole command after a prompt sign, to read and copy. */
export function CommandBlock({ command }: { command: string }) {
  const [copied, setCopied] = useState<string>()
  const isCopied = copied === command

  return (
    <div className="flex min-w-0 items-start gap-2.5 rounded-xl border bg-muted/40 py-1.5 pr-1.5 pl-3.5 font-mono text-[13px] leading-relaxed">
      <span aria-hidden="true" className="py-1 text-success select-none">
        ❯
      </span>
      <code className="max-h-40 min-w-0 flex-1 scroll-fade overflow-y-auto py-1 break-all select-text">
        {command}
      </code>
      <Button
        aria-label={isCopied ? "Copied" : "Copy command"}
        className="text-muted-foreground hover:text-foreground"
        onClick={() =>
          navigator.clipboard.writeText(command).then(
            () => setCopied(command),
            (error: unknown) => showError(error, "Couldn’t copy")
          )
        }
        size="icon-sm"
        variant="ghost"
      >
        {isCopied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}
