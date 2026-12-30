import { Button } from "@repo/ui/components/button"
import { Check, Copy } from "lucide-react"
import { useState } from "react"

interface Props {
  commands: readonly string[]
}

/** Terminal commands with a button that copies all of them. */
export function CopyCommands({ commands }: Props) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(commands.join("\n"))
      setState("copied")
    } catch {
      setState("failed")
    }
    window.setTimeout(() => setState("idle"), 2000)
  }

  return (
    <div className="flex items-start gap-2 rounded-xl bg-card p-2 ring-1 ring-input">
      <pre className="min-w-0 flex-1 overflow-x-auto scroll-fade-x px-2 py-2 font-mono text-sm leading-relaxed">
        {commands.join("\n")}
      </pre>
      <Button
        aria-label="Copy the commands"
        onClick={copy}
        size="icon"
        variant="ghost"
      >
        {state === "copied" ? <Check /> : <Copy />}
      </Button>
      <span aria-live="polite" className="sr-only">
        {state === "copied" && "Copied"}
        {state === "failed" && "Couldn’t copy. Select the text instead."}
      </span>
    </div>
  )
}
