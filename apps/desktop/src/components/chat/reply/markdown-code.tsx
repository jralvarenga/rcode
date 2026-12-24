import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@repo/ui/components/code-block"
import {
  Children,
  type ComponentProps,
  type CSSProperties,
  isValidElement,
  type ReactNode,
  useContext,
} from "react"
import { type ExtraProps, useIsCodeFenceIncomplete } from "streamdown"

import { PieceIn } from "@/components/chat/piece-in"
import { FileLink } from "@/components/chat/reply/file-link"
import { WatchChip } from "@/components/chat/watch/watch-chip"
import { ReplyTurnContext } from "@/contexts/chat/reply-turn-context"
import { useMentionedFile } from "@/hooks/chat/use-mentioned-file"
import { useHighlightedCode } from "@/hooks/use-highlighted-code"
import { type MarkdownNode, textOf } from "@/lib/chat/markdown-node"
import { WATCH_LANGUAGE } from "@/lib/chat/watches/spec"

/** Renders inline code, and fenced code as a block with its language. */
export function MarkdownCode({
  node,
  className,
  children,
  ...props
}: ComponentProps<"code"> & ExtraProps) {
  if (!("data-block" in props)) {
    return (
      <InlineCode text={textOf(node as MarkdownNode | undefined)}>
        {children}
      </InlineCode>
    )
  }
  return (
    <FencedCode
      code={typeof children === "string" ? children : ""}
      language={/language-(\S+)/.exec(className ?? "")?.[1] ?? ""}
    />
  )
}

interface InlineCodeProps {
  text: string
  children: ReactNode
}

/** Agents name files as code more often than they link to them. */
function InlineCode({ text, children }: InlineCodeProps) {
  const file = useMentionedFile(text)
  if (file) return <FileLink line={file.line} path={file.path} />
  return (
    <code
      {...animationOf(children)}
      className="inline-block max-w-full rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.875em] wrap-anywhere **:data-sd-animate:animate-none!"
    >
      {children}
    </code>
  )
}

/** Moves the animation of streamed words to their box, so it comes along. */
function animationOf(children: ReactNode): {
  "data-sd-animate"?: true
  style?: CSSProperties
} {
  const word = Children.toArray(children)[0]
  if (!isValidElement<{ style?: CSSProperties }>(word)) return {}
  return { "data-sd-animate": true, style: word.props.style }
}

interface FencedCodeProps {
  code: string
  language: string
}

function FencedCode({ code, language }: FencedCodeProps) {
  const isIncomplete = useIsCodeFenceIncomplete()
  const turnId = useContext(ReplyTurnContext)
  if (language === WATCH_LANGUAGE && turnId) {
    return <WatchChip code={code} isIncomplete={isIncomplete} turnId={turnId} />
  }
  return (
    <HighlightedCode
      code={code}
      isIncomplete={isIncomplete}
      language={language}
    />
  )
}

function HighlightedCode({
  code,
  language,
  isIncomplete,
}: FencedCodeProps & { isIncomplete: boolean }) {
  const lines = useHighlightedCode(code, language)

  return (
    <PieceIn>
      <CodeBlock className="bg-muted/40 text-[13px]">
        <CodeBlockHeader>
          <CodeBlockTitle className="font-normal text-muted-foreground">
            {language || "text"}
          </CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton disabled={isIncomplete} value={code} />
          </CodeBlockActions>
        </CodeBlockHeader>
        <CodeBlockContent>
          {lines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line is its number
            <CodeBlockLine key={index}>{line}</CodeBlockLine>
          ))}
        </CodeBlockContent>
      </CodeBlock>
    </PieceIn>
  )
}
