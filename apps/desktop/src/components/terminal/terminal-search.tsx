import { Button } from "@repo/ui/components/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { ArrowDown, ArrowUp, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { stopFinding } from "@/lib/terminal/store"
import { getSurface } from "@/lib/terminal/surface"

interface Props {
  terminalId: string
}

/** Finds text in a terminal, over its top corner. */
export function TerminalSearch({ terminalId }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [matches, setMatches] = useState({ index: -1, count: 0 })

  useEffect(() => {
    input.current?.focus()
    const search = getSurface(terminalId)?.search
    const listening = search?.onDidChangeResults((result) =>
      setMatches({ index: result.resultIndex, count: result.resultCount })
    )
    return () => {
      listening?.dispose()
      search?.clearDecorations()
    }
  }, [terminalId])

  const find = (text: string, by: 1 | -1, isTyping = false) =>
    getSurface(terminalId)?.find(text, by, isTyping)

  return (
    <search className="absolute top-2 right-3 z-20 w-72 animate-appear rounded-lg bg-popover shadow-md motion-reduce:animate-none">
      <InputGroup className="h-8">
        <InputGroupInput
          aria-label="Find in the terminal"
          autoComplete="off"
          onChange={(event) => {
            const { value } = event.target
            setQuery(value)
            if (!value) setMatches({ index: -1, count: 0 })
            // The latest output first, like a terminal's own search.
            find(value, -1, true)
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              stopFinding(terminalId)
            } else if (event.key === "Enter" && query) {
              event.preventDefault()
              find(query, event.shiftKey ? 1 : -1)
            }
          }}
          placeholder="Find"
          ref={input}
          spellCheck={false}
          value={query}
        />
        <InputGroupAddon align="inline-end" className="gap-0.5 pr-1">
          <span
            className="mr-1 font-mono text-xs text-muted-foreground tabular-nums"
            role="status"
          >
            {query &&
              (matches.count > 0
                ? `${matches.index + 1}/${matches.count}`
                : "None")}
          </span>
          <Button
            aria-label="Previous match"
            disabled={matches.count === 0}
            onClick={() => find(query, -1)}
            size="icon-xs"
            title="Previous match (↵)"
            variant="ghost"
          >
            <ArrowUp />
          </Button>
          <Button
            aria-label="Next match"
            disabled={matches.count === 0}
            onClick={() => find(query, 1)}
            size="icon-xs"
            title="Next match (⇧↵)"
            variant="ghost"
          >
            <ArrowDown />
          </Button>
          <Button
            aria-label="Stop finding"
            onClick={() => stopFinding(terminalId)}
            size="icon-xs"
            title="Close (Esc)"
            variant="ghost"
          >
            <X />
          </Button>
        </InputGroupAddon>
      </InputGroup>
    </search>
  )
}
