import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { Check, Copy } from "lucide-react"
import { useState } from "react"

import { showError } from "@/lib/errors"

interface Props {
  value: string
  /** Names what is copied, for screen readers and the error. */
  label: string
  className?: string
}

/** A line of text to copy, such as an address or a command. */
export function CopyField({ value, label, className }: Props) {
  const [copied, setCopied] = useState<string>()

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(value)
    } catch (error) {
      showError(error, `Couldn’t copy the ${label.toLowerCase()}`)
    }
  }

  const isCopied = copied === value
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1 rounded-lg border bg-muted/40 py-1 pr-1 pl-3",
        className
      )}
    >
      <code className="min-w-0 flex-1 overflow-x-auto scroll-fade-x py-1 font-mono text-xs whitespace-nowrap select-text">
        {value}
      </code>
      <Button
        aria-label={
          isCopied ? `${label} copied` : `Copy ${label.toLowerCase()}`
        }
        onClick={() => void copy()}
        size="icon-sm"
        variant="ghost"
      >
        {isCopied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}
