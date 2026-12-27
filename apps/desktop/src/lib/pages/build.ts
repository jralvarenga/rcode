/**
 * What a page may load: only what is in it. Agents read untrusted text, so a
 * page that could reach the network could send out what they know.
 */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ")

type Parts = {
  /** The theme's variables, as a CSS rule. */
  theme: string
  css: string
  script: string
}

/**
 * Puts rcode's own head before an agent's page. The parser ignores a second
 * doctype, `<html>` and `<head>`, so this works for documents and fragments,
 * and nothing in the page can come before its policy.
 */
export function buildDocument(
  html: string,
  { theme, css, script }: Parts
): string {
  return [
    "<!doctype html><html><head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style id="rcode-theme">${theme}</style>`,
    `<style>${css}</style>`,
    `<script>${script}</script>`,
    html,
  ].join("")
}

/** The names pages get, by the token of rcode each one takes its color from. */
const COLORS: Record<string, string> = {
  background: "background",
  foreground: "foreground",
  card: "card",
  "card-foreground": "card-foreground",
  popover: "popover",
  "popover-foreground": "popover-foreground",
  primary: "primary",
  "primary-foreground": "primary-foreground",
  secondary: "secondary",
  "secondary-foreground": "secondary-foreground",
  muted: "muted",
  "muted-foreground": "muted-foreground",
  accent: "accent",
  "accent-foreground": "accent-foreground",
  border: "border",
  input: "input",
  ring: "ring",
  link: "link",
  success: "success",
  warning: "warning",
  destructive: "destructive",
  // rcode's own chart colors are grays, which can't tell series apart.
  "chart-1": "project-blue",
  "chart-2": "project-orange",
  "chart-3": "project-green",
  "chart-4": "project-violet",
  "chart-5": "project-pink",
  "chart-6": "project-amber",
  radius: "radius",
}

/** Writes the variables of a page, reading each token of rcode's theme. */
export function buildTheme(
  scheme: "dark" | "light",
  read: (token: string) => string
): string {
  const variables = Object.entries(COLORS).map(
    ([name, token]) => `--${name}:${read(token).trim()}`
  )
  return `:root{color-scheme:${scheme};${variables.join(";")};--font-sans:"Geist Variable",system-ui,sans-serif;--font-mono:"SF Mono",SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace}`
}
