import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks"

import { answer } from "./backend"
import { OPEN_TABS } from "./data/chats"
import { models } from "./data/models"
import { TUNA_SHOP } from "./data/projects"

/** Starts over with each visit, and leaves the page's own storage alone. */
function memoryStorage(): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  }
}

// A new build takes the files of the one before it away, and a page that was
// open still asks for those. Loading again gets the new ones. The frame's name
// outlives that, so a file that is really gone doesn't load it forever.
window.addEventListener("vite:preloadError", (event) => {
  const now = Date.now()
  if (now - Number(window.name) < 10_000) return
  event.preventDefault()
  window.name = String(now)
  window.location.reload()
})

for (const name of ["localStorage", "sessionStorage"]) {
  Object.defineProperty(window, name, { value: memoryStorage() })
}

localStorage.setItem(
  "rcode-preferences",
  JSON.stringify({
    version: 4,
    state: {
      folder: TUNA_SHOP,
      folders: [TUNA_SHOP],
      model: models.opus,
      effort: "high",
    },
  })
)
localStorage.setItem(
  "rcode.tabs",
  JSON.stringify({ ids: OPEN_TABS, preview: undefined })
)

// A frame gets the color scheme of the element it's in, not the device's. The
// page around it knows the device's, and hears when it changes.
const { matchMedia } = window
const { parent } = window
window.matchMedia = (query) =>
  query.includes("prefers-color-scheme") && parent !== window
    ? parent.matchMedia(query)
    : matchMedia.call(window, query)

Object.assign(globalThis, { isTauri: true })
mockWindows("main")
mockConvertFileSrc("macos")
mockIPC(answer, { shouldMockEvents: true })

// Its window counts as the one in use, or the open chat would turn unread.
document.hasFocus = () => true

// The composer takes the cursor when it shows. In a frame, that would take it
// from the page around it, so nothing does until someone uses the app.
let isUsed = false
for (const event of ["pointerdown", "keydown"]) {
  window.addEventListener(
    event,
    () => {
      isUsed = true
    },
    { capture: true, once: true }
  )
}
const { focus } = HTMLElement.prototype
HTMLElement.prototype.focus = function (options) {
  if (isUsed) focus.call(this, { ...options, preventScroll: true })
}
/** What scrolls up and down around an element, inside the frame. */
function findScroller(element: Element): Element | null {
  let parent = element.parentElement
  while (parent) {
    const { overflowY } = getComputedStyle(parent)
    const canScroll = overflowY === "auto" || overflowY === "scroll"
    if (canScroll && parent.scrollHeight > parent.clientHeight) return parent
    parent = parent.parentElement
  }
  return null
}

const { scrollIntoView } = Element.prototype
Element.prototype.scrollIntoView = function (options) {
  if (!isUsed) return
  const place = typeof options === "object" && options ? options : {}
  const list = findScroller(this)
  if (place.block === "nearest" && list) {
    // Its nearest container can be one that only clips, which goes nowhere.
    const { top, bottom } = this.getBoundingClientRect()
    const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(this)
    const view = list.getBoundingClientRect()
    const over = top - Number.parseFloat(scrollMarginTop) - view.top
    const under = bottom + Number.parseFloat(scrollMarginBottom) - view.bottom
    const by = over < 0 ? over : Math.min(Math.max(under, 0), over)
    list.scrollBy({ top: by, behavior: place.behavior })
    if (place.inline === undefined) return
  }
  // `container` keeps the page around the frame still.
  scrollIntoView.call(this, {
    ...place,
    container: "nearest",
  } as ScrollIntoViewOptions)
}
