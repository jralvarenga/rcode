import { describe, expect, test } from "bun:test"

import { prepareMath } from "@/lib/chat/math"

const done = (text: string) => prepareMath(text, false)
const streaming = (text: string) => prepareMath(text, true)

describe("prepareMath", () => {
  test("reads LaTeX's own inline and display marks", () => {
    expect(done("A bar of span \\(L\\) with a load \\(P\\):")).toBe(
      "A bar of span $$L$$ with a load $$P$$:"
    )
    expect(done("\\[ I=\\frac{\\pi d^4}{64} \\]")).toBe(
      "$$\nI=\\frac{\\pi d^4}{64} \n$$".replace(" \n", "\n")
    )
  })

  test("keeps line breaks inside a formula", () => {
    expect(done("\\[\na &= b \\\\[4pt]\n\nc\n\\]")).toBe(
      "$$\na &= b \\\\[4pt]\nc\n$$"
    )
  })

  test("displays a one-line $$ formula, but not one in a sentence", () => {
    expect(done("$$x^2$$")).toBe("$$\nx^2\n$$")
    expect(done("so $$x^2$$ grows")).toBe("so $$x^2$$ grows")
  })

  test("reads single dollars that hug their content", () => {
    expect(done("where $x$ and $y_1 + 2$.")).toBe(
      "where $$x$$ and $$y_1 + 2$$."
    )
  })

  test("leaves prices and shell variables alone", () => {
    for (const text of [
      "It costs $5 and $10.",
      "From $5-$10 a month",
      "Set $HOME and $PATH first",
      "US$5, A$6",
      "An escaped \\$x\\$ too",
    ]) {
      expect(done(text)).toBe(text)
    }
  })

  test("leaves code alone", () => {
    for (const text of [
      "Write `\\(x\\)` or `$x$`",
      "```tex\n\\[ x \\]\n$$y$$\n```",
      "- ```sh\n  echo $a$\n  ```",
    ]) {
      expect(done(text)).toBe(text)
      expect(streaming(text)).toBe(text)
    }
  })

  test("still reads math after code", () => {
    expect(done("```\n$a$\n```\n\\(b\\)")).toBe("```\n$a$\n```\n$$b$$")
  })

  test("keeps a displayed formula inside its list or quote", () => {
    expect(done("1. \\[x\\]\n2. next")).toBe("1. $$\n   x\n   $$\n2. next")
    expect(done("> \\[\n> x\n> \\]")).toBe("> $$\n> x\n> $$")
  })

  test("moves a displayed formula out of its sentence", () => {
    expect(done("So \\[x\\] holds")).toBe("So\n\n$$\nx\n$$\n\nholds")
  })

  test("keeps a table's cells together", () => {
    expect(done("| \\(|x|\\) | b |")).toBe("| $$\\vert{}x\\vert{}$$ | b |")
  })

  test("waits for the rest of a formula while streaming", () => {
    expect(streaming("Then \\[ \\delta_{\\max}=\\frac{PL")).toBe("Then ")
    expect(streaming("Then \\(x")).toBe("Then ")
    expect(streaming("Then $x + ")).toBe("Then ")
    expect(streaming("Then $$x")).toBe("Then ")
    expect(streaming("Then \\")).toBe("Then ")
    expect(streaming("It costs $5 and")).toBe("It costs $5 and")
  })

  test("doesn't hide the reply after a stray mark", () => {
    const text = "Use \\[ here.\n\nThen go on"
    expect(streaming(text)).toBe(text)
  })

  test("leaves a fence that is still streaming alone", () => {
    const text = "```tex\n$$y$$\n\\[ x"
    expect(streaming(text)).toBe(text)
  })

  test("shows everything once the text is complete", () => {
    expect(done("Then \\[ x")).toBe("Then \\[ x")
  })

  test("reads math after a stray backtick once the text is complete", () => {
    expect(done("literal ` then $x$")).toBe("literal ` then $$x$$")
    expect(streaming("literal `a $x$")).toBe("literal `a $x$")
  })

  test("keeps a greater-than sign that starts a line", () => {
    expect(done("\\[x\n> 0\\]")).toBe("$$\nx\n> 0\n$$")
    expect(done("> \\[x\n> > 0\\]")).toBe("> $$\n> x\n> > 0\n> $$")
  })

  test("reads a long line of code spans in time that grows with its length", () => {
    const line = "use `foo` and `bar` ".repeat(20_000)
    const started = performance.now()
    expect(streaming(`${line}then \\(x\\)`)).toBe(`${line}then $$x$$`)
    // Copying the rest of the text for every span took over a second here.
    expect(performance.now() - started).toBeLessThan(500)
  })
})
