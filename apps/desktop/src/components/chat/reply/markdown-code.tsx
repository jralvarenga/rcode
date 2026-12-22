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
} from "react"
import { type ExtraProps, useIsCodeFenceIncomplete } from "streamdown"

import { PieceIn } from "@/components/chat/piece-in"
import { useHighlightedCode } from "@/hooks/use-highlighted-code"

/** Renders inline code, and fenced code as a block with its language. */
export function MarkdownCode({
  node: _node,
  className,
  children,
  ...props
}: ComponentProps<"code"> & ExtraProps) {
  if (!("data-block" in props)) {
    return (
      <code
        {...animationOf(children)}
        className="inline-block max-w-full rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.875em] wrap-anywhere **:data-sd-animate:animate-none!"
      >
        {children}
      </code>
    )
  }
  return (
    <FencedCode
      code={typeof children === "string" ? children : ""}
      language={/language-(\S+)/.exec(className ?? "")?.[1] ?? ""}
    />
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
  const lines = useHighlightedCode(code, language)

  return (
    <PieceIn>
      <CodeBlock className="bg-muted/40">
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
