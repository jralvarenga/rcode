import { afterAll, describe, expect, test } from "bun:test"
import { QueryClientProvider } from "@tanstack/react-query"
import { renderToStaticMarkup } from "react-dom/server"

/** What the modules ask of a page while they load. Nothing here draws one. */
const page = { addEventListener() {}, removeEventListener() {} }
const stubs = {
  window: page,
  document: { ...page, compatMode: "CSS1Compat" },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
for (const [name, value] of Object.entries(stubs)) {
  Object.defineProperty(globalThis, name, { configurable: true, value })
}
const { Markdown } = await import("@/components/chat/reply/markdown")
const { queryClient } = await import("@/lib/query-client")

afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const issue = "https://github.com/acme/atlas/issues/42"
const picture = "https://github.com/user-attachments/assets/one"

function render(text: string, baseUrl?: string): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <Markdown baseUrl={baseUrl} isStreaming={false} text={text} />
    </QueryClientProvider>
  )
}

describe("an image in Markdown", () => {
  test("is only a link in a chat", () => {
    const html = render(`![Chart](${picture})`)
    expect(html).toContain(`href="${picture}"`)
    expect(html).not.toContain('role="img"')
  })

  test("is only a link on a host whose pictures rcode can’t read", () => {
    const html = render(
      "![Chart](https://example.com/chart.png)",
      "https://bitbucket.org/acme/atlas/pull-requests/1"
    )
    expect(html).toContain('href="https://example.com/chart.png"')
    expect(html).not.toContain('role="img"')
  })

  test("has its place on an issue, and its address is never asked for", () => {
    const html = render(`![Chart](${picture})`, issue)
    expect(html).toContain('aria-label="Chart"')
    expect(html).not.toContain(`src="${picture}"`)
  })

  test("keeps the size its author gave it", () => {
    const html = render(
      `<img width="300" height="200" alt="Chart" src="${picture}">`,
      issue
    )
    expect(html).toContain("width:300px")
    expect(html).toContain("aspect-ratio:300 / 200")
  })
})
