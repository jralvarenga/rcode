import geist from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?inline"

import { buildDocument, buildTheme } from "@/lib/pages/build"
import css from "@/lib/pages/frame.css?raw"
import script from "@/lib/pages/frame.js?raw"

/** A frame has no access to the window's fonts, so the page brings its own. */
const font = `@font-face{font-family:"Geist Variable";font-weight:100 900;src:url(${geist}) format("woff2")}`

/** rcode's colors as they are now, for a page that is open or about to be. */
export function readTheme(scheme?: "dark" | "light"): string {
  const root = document.documentElement
  const styles = getComputedStyle(root)
  return buildTheme(
    scheme ?? (root.classList.contains("dark") ? "dark" : "light"),
    (name) => styles.getPropertyValue(`--${name}`)
  )
}

/** The whole document of a page, ready for its frame. */
export function toDocument(html: string): string {
  return buildDocument(html, { theme: readTheme(), css: font + css, script })
}
