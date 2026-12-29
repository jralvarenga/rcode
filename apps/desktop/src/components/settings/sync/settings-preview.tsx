import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@repo/ui/components/code-block"
import { useId } from "react"

import { useSettingsText } from "@/hooks/settings/use-settings-sync"
import { useHighlightedCode } from "@/hooks/use-highlighted-code"

/** The file itself, as this computer would write it right now. */
export function SettingsPreview() {
  const id = useId()
  const text = useSettingsText()
  const lines = useHighlightedCode(text, "json")

  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium" id={id}>
          What syncs
        </h3>
        <p className="text-muted-foreground">
          These settings, the skills you added, and your projects by their Git
          remote. Accounts, permissions, MCP servers, files and chats stay on
          this computer. Turn a project off in its Edit dialog.
        </p>
      </header>
      <CodeBlock className="rounded-xl bg-muted/40 text-[13px]">
        <CodeBlockHeader className="border-b pb-3">
          <CodeBlockTitle className="font-mono text-[13px] font-normal text-muted-foreground">
            settings.json
          </CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton value={text} />
          </CodeBlockActions>
        </CodeBlockHeader>
        <pre
          className="max-h-80 scroll-fade overflow-auto overscroll-contain px-4 py-3 font-mono leading-relaxed outline-none"
          data-slot="code-block-content"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolls with the keyboard
          tabIndex={0}
        >
          {lines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line is its number
            <CodeBlockLine key={index}>{line}</CodeBlockLine>
          ))}
        </pre>
      </CodeBlock>
    </section>
  )
}
