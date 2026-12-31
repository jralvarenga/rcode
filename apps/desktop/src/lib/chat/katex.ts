import "katex/dist/katex.min.css"
// Copies a selected formula as LaTeX, not as loose symbols.
import "katex/contrib/copy-tex"

import katex from "katex"

/** Draws a formula as HTML, or undefined when LaTeX can't read it. */
export function renderMath(
  formula: string,
  isBlock: boolean
): string | undefined {
  try {
    return katex.renderToString(formula, {
      displayMode: isBlock,
      // Agents are looser than LaTeX, for example with accented text.
      strict: "ignore",
      // Formulas can't add links, images or styles to the page.
      trust: false,
      maxSize: 20,
    })
  } catch {
    return undefined
  }
}
