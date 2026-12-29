/**
 * What runs inside the pages of the built-in browser. Each function is sent as
 * text, so it can't use anything outside of itself.
 */

/** Where the view's script runs, out of reach of the page's own. */
export const WORLD = "rcode"
/** What it calls to tell rcode something. */
export const BINDING = "rcodeView"

/**
 * Says how the pointer should look, and hands native menus to rcode, because a
 * browser without a window has nowhere to open them.
 */
export function viewScript(): void {
  const scope = globalThis as unknown as {
    rcodeView: (message: string) => void
    rcodeChoose?: (index: number) => void
  }
  const tell = (message: unknown) => scope.rcodeView(JSON.stringify(message))
  // The browser doesn't say when a title changes, and apps do it all the time.
  if (window.top === window) {
    let title: string | undefined
    const say = () => {
      if (document.title === title) return
      title = document.title
      tell({ kind: "title", title: title.slice(0, 500) })
    }
    const follow = () => {
      say()
      new MutationObserver(say).observe(document.head ?? document, {
        childList: true,
        characterData: true,
        subtree: true,
      })
    }
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", follow, { once: true })
    } else follow()
  }
  let cursor = ""
  document.addEventListener(
    "mousemove",
    (event) => {
      const target = event.composedPath()[0]
      if (!(target instanceof Element)) return
      const next = getComputedStyle(target).cursor
      if (next === cursor) return
      cursor = next
      tell({ kind: "cursor", cursor })
    },
    { capture: true, passive: true }
  )
  document.addEventListener(
    "mousedown",
    (event) => {
      const target = event.composedPath()[0]
      if (!(target instanceof Element) || event.button !== 0) return
      const select = target.closest("select")
      if (!select || select.disabled || select.multiple || select.size > 1) {
        return
      }
      event.preventDefault()
      select.focus()
      scope.rcodeChoose = (index) => {
        if (select.selectedIndex === index) return
        select.selectedIndex = index
        select.dispatchEvent(new Event("input", { bubbles: true }))
        select.dispatchEvent(new Event("change", { bubbles: true }))
      }
      const { left, top, width, height } = select.getBoundingClientRect()
      let [x, y] = [left, top]
      try {
        // Inside frames of the same site, their places add up.
        for (let view: Window = window; view.frameElement; view = view.parent) {
          const frame = view.frameElement.getBoundingClientRect()
          x += frame.left
          y += frame.top
        }
      } catch {
        // A frame of another site doesn't say where it is.
      }
      tell({
        kind: "select",
        rect: { x, y, width, height },
        options: [...select.options].slice(0, 500).map((option) => ({
          label: option.label.trim() || option.value,
          isDisabled:
            option.disabled ||
            (option.parentElement instanceof HTMLOptGroupElement &&
              option.parentElement.disabled),
        })),
        selected: select.selectedIndex,
      })
    },
    { capture: true }
  )
}

/**
 * Why an element can't be acted on at a point, or nothing. `this` is the
 * element.
 */
export function blockedReason(this: Node, x: number, y: number): string {
  const element = this instanceof Element ? this : this.parentElement
  if (!element?.isConnected) return "gone"
  if (getComputedStyle(element).visibility !== "visible") return "hidden"
  if (
    element.matches(":disabled") ||
    element.closest('[aria-disabled="true"]')
  ) {
    return "disabled"
  }
  // A frame's own coordinates aren't the page's.
  if (window !== window.top) return ""
  let hit = document.elementFromPoint(x, y)
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y)
    if (!inner || inner === hit) break
    hit = inner
  }
  if (!hit) return "outside"
  if (hit.closest("label")?.control === element) return ""
  for (let at: Node | null = hit; at; ) {
    if (at === element) return ""
    at = at instanceof ShadowRoot ? at.host : at.parentNode
  }
  const { id, classList, localName } = hit
  const name = id ? `#${id}` : classList[0] ? `.${classList[0]}` : ""
  return `covered by <${localName}${name}>`
}

/** Every visible match of a CSS selector, or the smallest ones with a text. */
export function findMatches(kind: "css" | "text", wanted: string): Element[] {
  const isVisible = (element: Element) =>
    element.checkVisibility({ visibilityProperty: true })
  if (kind === "css") {
    const all = [...document.querySelectorAll(wanted)]
    const visible = all.filter(isVisible)
    return visible.length ? visible : all.slice(0, 1)
  }
  const exact = /^(["'])(.*)\1$/s.exec(wanted)?.[2]
  const clean = (text: string) => text.replace(/\s+/g, " ").trim()
  const lower = clean(wanted).toLowerCase()
  const matches = (element: Element) => {
    const text = clean(
      element instanceof HTMLInputElement &&
        ["button", "submit", "reset"].includes(element.type)
        ? element.value
        : element instanceof HTMLElement
          ? // biome-ignore lint/performance/useDomNodeTextContent: only what is drawn counts.
            element.innerText
          : (element.textContent ?? "")
    )
    return exact === undefined
      ? text.toLowerCase().includes(lower)
      : text === clean(exact)
  }
  const found = [...(document.body?.querySelectorAll("*") ?? [])].filter(
    (element) =>
      !["SCRIPT", "STYLE", "NOSCRIPT"].includes(element.tagName) &&
      isVisible(element) &&
      matches(element)
  )
  return found.filter(
    (element) =>
      !found.some((other) => other !== element && element.contains(other))
  )
}

/** Selects what a field holds, so typing replaces it. */
export function selectContent(this: HTMLElement): void {
  if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) {
    this.select()
    return
  }
  const range = document.createRange()
  range.selectNodeContents(this)
  const selection = getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/** Fills a field that has a picker instead of text. Says whether it is one. */
export function fillPicker(this: HTMLElement, value: string): boolean {
  const pickers = [
    "date",
    "time",
    "datetime-local",
    "month",
    "week",
    "color",
    "range",
  ]
  if (!(this instanceof HTMLInputElement) || !pickers.includes(this.type)) {
    return false
  }
  // The page's framework can have replaced the element's own setter.
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )?.set?.call(this, value)
  if (this.value !== value) {
    throw new Error(`${JSON.stringify(value)} isn't a valid ${this.type}.`)
  }
  this.dispatchEvent(new Event("input", { bubbles: true }))
  this.dispatchEvent(new Event("change", { bubbles: true }))
  return true
}

/** Chooses options of a menu by value or label, and returns their values. */
export function chooseOptions(this: HTMLElement, wanted: string[]): string[] {
  if (!(this instanceof HTMLSelectElement)) {
    throw new Error(
      "It isn't a <select>. Click it open, then click the option."
    )
  }
  if (wanted.length > 1 && !this.multiple) {
    throw new Error("This <select> takes one option.")
  }
  const options = [...this.options]
  const chosen = wanted.map((one) => {
    const option =
      options.find(({ value }) => value === one) ??
      options.find(({ label }) => label.trim() === one.trim())
    if (!option) {
      const names = options.slice(0, 30).map(({ label }) => label.trim())
      throw new Error(
        `It has no option ${JSON.stringify(one)}. It has: ${names.join(", ")}.`
      )
    }
    return option
  })
  if (!chosen.length) this.selectedIndex = -1
  for (const option of options) {
    if (this.multiple || chosen.includes(option)) {
      option.selected = chosen.includes(option)
    }
  }
  this.dispatchEvent(new Event("input", { bubbles: true }))
  this.dispatchEvent(new Event("change", { bubbles: true }))
  return [...this.selectedOptions].map(({ value }) => value)
}

/** What rcode learns about an element the person points at. */
export type PointedElement = {
  rect: { x: number; y: number; width: number; height: number }
  tag: string
  text: string
  selector: string
  html: string
  components: string[]
  source: string
  styles: Record<string, string>
}

/** Describes the element at a point of the page. */
export function describePoint(x: number, y: number): PointedElement | null {
  let left = 0
  let top = 0
  let element = document.elementFromPoint(x, y)
  for (;;) {
    let inner: Element | null | undefined
    if (element?.shadowRoot) {
      inner = element.shadowRoot.elementFromPoint(x - left, y - top)
    } else if (element?.localName === "iframe") {
      // Nothing is there for a frame of another site.
      const page = (element as HTMLIFrameElement).contentDocument
      const frame = element.getBoundingClientRect()
      inner = page?.elementFromPoint(x - left - frame.left, y - top - frame.top)
      if (inner) {
        left += frame.left
        top += frame.top
      }
    }
    if (!inner || inner === element) break
    element = inner
  }
  if (!element) return null

  const own = element
  const steps: string[] = []
  const root = own.getRootNode() as Document | ShadowRoot
  const isUnique = (selector: string) => {
    try {
      return root.querySelectorAll(selector).length === 1
    } catch {
      return false
    }
  }
  for (let at: Element | null = own; at; at = at.parentElement) {
    const testId = at.getAttribute("data-testid")
    const parent: Element | null = at.parentElement
    const twins = parent
      ? [...parent.children].filter((one) => one.localName === at?.localName)
      : []
    const step = at.id
      ? `#${CSS.escape(at.id)}`
      : testId
        ? `[data-testid=${JSON.stringify(testId)}]`
        : twins.length > 1
          ? `${at.localName}:nth-of-type(${twins.indexOf(at) + 1})`
          : at.localName
    steps.unshift(step)
    if (isUnique(steps.join(" > "))) break
  }

  // React leaves its own notes on the elements it makes.
  type Fiber = {
    type?: unknown
    return?: Fiber | null
    _debugSource?: { fileName?: string; lineNumber?: number }
  }
  const components: string[] = []
  let source = ""
  const key = Object.keys(own).find((name) => name.startsWith("__reactFiber$"))
  let fiber = key
    ? (own as unknown as Record<string, Fiber | undefined>)[key]
    : undefined
  for (let steps = 0; fiber && steps < 60 && components.length < 4; steps++) {
    const type = fiber.type as
      | { displayName?: unknown; name?: unknown }
      | undefined
    const name = type && (type.displayName ?? type.name)
    if (typeof name === "string" && /^[A-Z]\w{2,}/.test(name)) {
      if (components.at(-1) !== name) components.push(name)
    }
    const { fileName, lineNumber } = fiber._debugSource ?? {}
    if (!source && fileName) source = `${fileName}:${lineNumber ?? 1}`
    fiber = fiber.return ?? undefined
  }

  const computed = getComputedStyle(own)
  const styles: Record<string, string> = {}
  for (const name of [
    "display",
    "color",
    "background-color",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "padding",
    "margin",
    "border",
    "border-radius",
    "gap",
  ]) {
    const value = computed.getPropertyValue(name)
    if (value && !/^(0px|normal|none|rgba\(0, 0, 0, 0\))$/.test(value)) {
      styles[name] = value.slice(0, 120)
    }
  }
  const rect = own.getBoundingClientRect()
  return {
    rect: {
      x: rect.x + left,
      y: rect.y + top,
      width: rect.width,
      height: rect.height,
    },
    tag: own.localName,
    // biome-ignore lint/performance/useDomNodeTextContent: only what is drawn counts.
    text: (own instanceof HTMLElement ? own.innerText : "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120),
    selector: steps.join(" > "),
    html: (own.cloneNode(own.childElementCount < 6) as Element).outerHTML.slice(
      0,
      1000
    ),
    components,
    source,
    styles,
  }
}
