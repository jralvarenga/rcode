// Runs first in every page an agent shows, inside its sandboxed frame. After
// T3 Code's HTML render bootstrap. It's inlined as it is, so it can't import.
;(() => {
  const host = window.parent
  const root = document.documentElement
  const send = (message) =>
    host.postMessage({ from: "rcode-page", ...message }, "*")

  // What the check tells the agent, so it can fix the page.
  let problems = 0
  const report = (kind, text) => {
    if (problems++ < 20)
      send({ type: "problem", kind, text: String(text).slice(0, 500) })
  }
  window.addEventListener("error", (event) => {
    report("error", `${event.message} (line ${event.lineno})`)
  })
  window.addEventListener("unhandledrejection", ({ reason }) => {
    report("error", reason?.message ?? reason)
  })
  document.addEventListener("securitypolicyviolation", (event) => {
    report("blocked", `${event.effectiveDirective}: ${event.blockedURI}`)
  })
  const logError = console.error
  console.error = (...args) => {
    report("console", args.map((arg) => arg?.message ?? arg).join(" "))
    logError.apply(console, args)
  }

  const measure = () => {
    const box = root.getBoundingClientRect().height
    const isTaller = root.scrollHeight > root.clientHeight
    // scrollHeight is rounded, and a frame a fraction short scrolls.
    return Math.ceil(isTaller ? Math.max(root.scrollHeight, box) : box)
  }
  let last = 0
  const sendHeight = () => {
    const height = measure()
    if (height === last) return
    last = height
    send({ type: "size", height })
  }
  const observer = new ResizeObserver(sendHeight)
  observer.observe(root)
  document.addEventListener("DOMContentLoaded", () => {
    if (document.body) observer.observe(document.body)
    sendHeight()
  })
  window.addEventListener("load", () => {
    sendHeight()
    send({ type: "ready" })
  })

  window.addEventListener("message", ({ source, data }) => {
    if (source !== host || data?.from !== "rcode") return
    if (data.type === "theme") {
      document.getElementById("rcode-theme").textContent = data.css
    }
    if (data.type === "measure") {
      send({
        type: "measured",
        id: data.id,
        height: measure(),
        overflow: Math.max(0, root.scrollWidth - root.clientWidth),
        // biome-ignore lint/performance/useDomNodeTextContent: only include text visible to the reader.
        text: (document.body?.innerText ?? "").trim().slice(0, 8000),
      })
    }
  })

  // Keep ordinary links inside the page.
  document.addEventListener("click", (event) => {
    const link = event.composedPath().find((node) => node.matches?.("a[href]"))
    const address = link?.getAttribute("href")
    if (address && !address.startsWith("#")) event.preventDefault()
  })

  // A file dropped on a page would replace it.
  for (const name of ["dragover", "drop"]) {
    window.addEventListener(name, (event) => event.preventDefault())
  }

  // These scroll the chat too, which only a click should do.
  const scrollIntoView = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (options) {
    if (navigator.userActivation?.isActive) scrollIntoView.call(this, options)
  }
  const focus = HTMLElement.prototype.focus
  HTMLElement.prototype.focus = function (options) {
    focus.call(this, { ...options, preventScroll: true })
  }
})()
