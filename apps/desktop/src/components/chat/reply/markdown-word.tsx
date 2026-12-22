import type { ComponentProps } from "react"
import type { ExtraProps } from "streamdown"

/**
 * A word that is streaming in. Streamdown keeps the space after it in the same
 * span, but a moving box drops that space, so it goes outside. Lines then
 * break where they will once the reply is done.
 */
export function MarkdownWord({
  node: _node,
  children,
  ...props
}: ComponentProps<"span"> & ExtraProps) {
  if (!("data-sd-animate" in props) || typeof children !== "string") {
    return <span {...props}>{children}</span>
  }
  const word = children.trim()
  const start = children.indexOf(word)
  return (
    <>
      {children.slice(0, start)}
      <span {...props}>{word}</span>
      {children.slice(start + word.length)}
    </>
  )
}
