import remarkMath from "remark-math"
import type { PluginConfig } from "streamdown"

type Node = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

/**
 * Turns formulas into `<math>` elements that hold their LaTeX, for
 * `MarkdownMath` to draw. The text animation skips them by that name, so it
 * doesn't take a formula apart.
 */
function rehypeMath(): (tree: Node) => void {
  function visit(node: Node): void {
    node.children = node.children?.map((child) => {
      const code = child.tagName === "pre" ? child.children?.[0] : child
      const classes = code?.properties?.className
      if (Array.isArray(classes) && classes.includes("language-math")) {
        // The sanitizer drops the class that says which one it is, but only a
        // displayed formula, or a ```math fence, is in a `<pre>`.
        const isInline = code === child
        return {
          type: "element",
          tagName: "math",
          properties: { display: isInline ? "inline" : "block" },
          children: code?.children ?? [],
        }
      }
      visit(child)
      return child
    })
  }
  return visit
}

/** Reads and draws math in what agents write. */
export const mathPlugin: NonNullable<PluginConfig["math"]> = {
  name: "katex",
  type: "math",
  remarkPlugin: [remarkMath, { singleDollarTextMath: false }],
  rehypePlugin: rehypeMath,
}
