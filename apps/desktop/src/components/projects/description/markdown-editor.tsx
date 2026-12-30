import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { FileCode } from "lucide-react"
import { useEffect, useEffectEvent, useMemo, useState } from "react"

import type { EditorPictures } from "@/components/pictures/editor-pictures"
import { MarkdownPage } from "@/components/projects/description/markdown-page"
import { showError } from "@/lib/errors"
import { takePictures, withPictures } from "@/lib/pictures/pending"
import { dropEscapes, splitFrontmatter } from "@/lib/projects/markdown"

interface Props {
  /** The Markdown to start with. */
  value: string
  onChange: (markdown: string) => void
  /** Called while someone types in a table, which reports it later. */
  onTableInput?: () => void
  /**
   * `page` fills a dialog, `inline` grows with its text in a page that scrolls,
   * and `pane` fills one part of a dialog, with fewer tools, under the text.
   */
  layout?: "page" | "inline" | "pane"
  /** Leaves out the escapes, for text that is also read as it's written. */
  isPlain?: boolean
  /** Lets the text have pictures, on hosts that show them. */
  pictures?: EditorPictures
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
  layout = "page",
  isPlain = false,
  pictures,
  placeholder = "What is this project? Write here, or paste Markdown.",
}: Props) {
  const [markdown, setMarkdown] = useState(value)
  const [mode, setMode] = useState<"page" | "source">("page")
  const isInline = layout === "inline"
  const isPane = layout === "pane"
  const [popups, setPopups] = useState<HTMLElement | null>(null)
  // The properties at the top aren't part of the page.
  const { frontmatter, body } = splitFrontmatter(markdown)

  function change(next: string): void {
    setMarkdown(next)
    onChange(next)
  }

  // The editor keeps the events of a table's cells from React.
  const reportInput = useEffectEvent(() => onTableInput?.())
  useEffect(() => {
    const report = ({ target }: Event) => {
      if (target instanceof Element && target.closest("table")) reportInput?.()
    }
    popups?.addEventListener("beforeinput", report, true)
    return () => popups?.removeEventListener("beforeinput", report, true)
  }, [popups])

  const switcher = useMemo(
    () =>
      isPane ? (
        <Button
          aria-label="Edit as Markdown"
          aria-pressed={mode === "source"}
          className="ml-auto text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          onClick={() => setMode(mode === "page" ? "source" : "page")}
          size="icon-sm"
          title="Edit as Markdown"
          type="button"
          variant="ghost"
        >
          <FileCode />
        </Button>
      ) : (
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
              onClick={() => setMode(item)}
              size="xs"
              type="button"
              variant="ghost"
            >
              {item === "page" ? "Page" : "Markdown"}
            </Button>
          ))}
        </fieldset>
      ),
    [mode, isPane]
  )

  return (
    <div
      className={cn(
        "flex flex-col",
        isInline ? "rcode-editor-inline" : "min-h-0 flex-1",
        isPane && "rcode-editor-pane"
      )}
      ref={setPopups}
    >
      {mode === "source" ? (
        <>
          <div
            className={cn(
              "flex shrink-0 items-center gap-3 border-b px-3",
              isInline ? "h-11" : "h-13",
              isPane && "order-1 h-10 border-t border-b-0 px-2.5"
            )}
          >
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
                : "min-h-0 flex-1 scroll-fade",
              layout === "page" && "px-[max(2.5rem,calc(50%-20.5rem))] py-8",
              isPane && "px-5 py-3"
            )}
            onChange={(event) => change(event.currentTarget.value)}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files)
              if (!pictures?.canAdd || !files.length) return
              event.preventDefault()
              const added = withPictures("", takePictures(files))
              const { selectionStart, selectionEnd, value } =
                event.currentTarget
              if (!added) return
              change(
                value.slice(0, selectionStart) +
                  added +
                  value.slice(selectionEnd)
              )
            }}
            spellCheck={false}
            value={markdown}
          />
        </>
      ) : (
        popups && (
          <MarkdownPage
            isCompact={isPane}
            onChange={(next) =>
              change(`${frontmatter}${isPlain ? dropEscapes(next) : next}`)
            }
            onError={(message) => {
              showError(
                message,
                "This text has something the page view can’t show"
              )
              setMode("source")
            }}
            pictures={pictures}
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
