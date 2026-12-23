import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { useEffect, useEffectEvent, useMemo, useState } from "react"

import { MarkdownPage } from "@/components/projects/description/markdown-page"
import { splitFrontmatter } from "@/lib/projects/markdown"

interface Props {
  /** The Markdown to start with. */
  value: string
  onChange: (markdown: string) => void
  /** Called while someone types in a table, which reports it later. */
  onTableInput: () => void
  /** Grows with its text in a page that scrolls, instead of filling a dialog. */
  isInline?: boolean
  placeholder?: string
}

/**
 * Edits Markdown as a page, or as its source. A file the page can't show, such
 * as one with unclosed tags, opens as its source.
 */
export function MarkdownEditor({
  value,
  onChange,
  onTableInput,
  isInline = false,
  placeholder = "What is this project? Write here, or paste Markdown.",
}: Props) {
  const [markdown, setMarkdown] = useState(value)
  const [mode, setMode] = useState<"page" | "source">("page")
  const [error, setError] = useState("")
  const [popups, setPopups] = useState<HTMLElement | null>(null)
  // The properties at the top aren't part of the page.
  const { frontmatter, body } = splitFrontmatter(markdown)

  function change(next: string): void {
    setMarkdown(next)
    onChange(next)
  }

  // The editor keeps the events of a table's cells from React.
  const reportInput = useEffectEvent(onTableInput)
  useEffect(() => {
    const report = ({ target }: Event) => {
      if (target instanceof Element && target.closest("table")) reportInput()
    }
    popups?.addEventListener("beforeinput", report, true)
    return () => popups?.removeEventListener("beforeinput", report, true)
  }, [popups])

  const switcher = useMemo(
    () => (
      <fieldset
        aria-label="View"
        className="ml-auto flex shrink-0 rounded-lg bg-muted p-0.5"
      >
        {(["page", "source"] as const).map((item) => (
          <Button
            aria-pressed={mode === item}
            className={cn(
              "h-6 rounded-md px-2.5 font-normal",
              mode === item
                ? "bg-background shadow-xs hover:bg-background dark:bg-accent"
                : "text-muted-foreground hover:bg-transparent"
            )}
            key={item}
            onClick={() => {
              setError("")
              setMode(item)
            }}
            size="xs"
            variant="ghost"
          >
            {item === "page" ? "Page" : "Markdown"}
          </Button>
        ))}
      </fieldset>
    ),
    [mode]
  )

  return (
    <div
      className={cn(
        "flex flex-col",
        isInline ? "rcode-editor-inline" : "min-h-0 flex-1"
      )}
      ref={setPopups}
    >
      {mode === "source" ? (
        <>
          <div
            className={cn(
              "flex shrink-0 items-center gap-3 border-b px-3",
              isInline ? "h-11" : "h-13"
            )}
          >
            {error && (
              <p className="min-w-0 truncate pl-2 text-warning" title={error}>
                This text has something the page view can’t show.
              </p>
            )}
            {switcher}
          </div>
          <textarea
            aria-label="Markdown"
            // biome-ignore lint/a11y/noAutofocus: it takes the page's place
            autoFocus
            className={cn(
              "w-full resize-none bg-transparent font-mono text-[0.8125rem] leading-6 outline-none",
              isInline
                ? "field-sizing-content min-h-40 px-3 py-3"
                : "min-h-0 flex-1 scroll-fade px-[max(2.5rem,calc(50%-20.5rem))] py-8"
            )}
            onChange={(event) => change(event.currentTarget.value)}
            spellCheck={false}
            value={markdown}
          />
        </>
      ) : (
        popups && (
          <MarkdownPage
            onChange={(next) => change(`${frontmatter}${next}`)}
            onError={(message) => {
              setError(message)
              setMode("source")
            }}
            placeholder={placeholder}
            popups={popups}
            value={body}
          >
            {switcher}
          </MarkdownPage>
        )
      )}
    </div>
  )
}
