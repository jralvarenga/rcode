import { rect, rounded } from "@/lib/skyline"

/** The size of a phone, in pixels of the art. */
interface Size {
  width: number
  height: number
}

/** A phone with an rcode chat on it, one path per color. */
export interface Phone {
  /** The frame around the screen. */
  body: string
  /** One pixel of light along the frame's left edge. */
  rim: string
  screen: string
  /** The status bar's island, the chat's dividers and the cards' borders. */
  line: string
  /** The person's message and the cards' insides. */
  surface: string
  /** Lines of text. */
  text: string
  /** The title, the Allow button and the send button. */
  ink: string
  /** What sits on the ink, in the screen's color. */
  onInk: string
  claude: string
  added: string
  addedMark: string
  removed: string
  removedMark: string
  /** The request's mark and its border. */
  warning: string
  /** The connection's dot in the title bar. */
  online: string
}

/** The outline of a rounded rectangle, one pixel wide. */
function outline(x: number, y: number, width: number, height: number) {
  return (
    rect(x + 1, y, width - 2, 1) +
    rect(x + 1, y + height - 1, width - 2, 1) +
    rect(x, y + 1, 1, height - 2) +
    rect(x + width - 1, y + 1, 1, height - 2)
  )
}

/** Claude's mark: a spark of eight points. */
function spark(x: number, y: number): string {
  const points = [
    [3, 0],
    [3, 1],
    [1, 1],
    [5, 1],
    [2, 2],
    [4, 2],
    [0, 3],
    [1, 3],
    [2, 3],
    [3, 3],
    [4, 3],
    [5, 3],
    [6, 3],
    [2, 4],
    [4, 4],
    [1, 5],
    [5, 5],
    [3, 5],
    [3, 6],
  ]
  return points.map(([px, py]) => rect(x + px, y + py, 1, 1)).join("")
}

/** Lines of text, as bars of `widths` shares of `width`, every `gap` pixels. */
function lines(
  x: number,
  y: number,
  width: number,
  widths: readonly number[],
  gap = 4
): string {
  return widths
    .map((share, row) => rect(x, y + row * gap, Math.round(width * share), 2))
    .join("")
}

/**
 * Draws a phone with rcode's chat on it: the person's question, Claude's
 * reply with a diff, a request to run a command with Deny and Allow, and the
 * composer.
 */
export function drawPhone({ width, height }: Size): Phone {
  const frame = 4
  const screen = { x: frame, y: frame, w: width - frame * 2 }
  const left = screen.x + 5
  const inner = screen.w - 10
  const right = left + inner
  const middle = Math.round(width / 2)
  const phone: Phone = {
    body: rounded(0, 0, width, height, 7),
    rim: rect(1, 8, 1, height - 16),
    screen: rounded(frame, frame, screen.w, height - frame * 2, 5),
    line: "",
    surface: "",
    text: "",
    ink: "",
    onInk: "",
    claude: "",
    added: "",
    addedMark: "",
    removed: "",
    removedMark: "",
    warning: "",
    online: "",
  }

  // The status bar: the time, the island, the signal and the battery.
  phone.ink +=
    rect(left + 1, 9, 9, 2) +
    rounded(
      middle - Math.round(inner * 0.16),
      7,
      Math.round(inner * 0.16) * 2,
      6,
      2
    ) +
    rect(right - 15, 10, 1, 1) +
    rect(right - 13, 9, 1, 2) +
    rect(right - 11, 8, 1, 3) +
    rect(right - 8, 8, 7, 3) +
    rect(right - 1, 9, 1, 1)

  // The title bar: back, the chat's title, its project and the connection.
  let y = 19
  phone.ink +=
    rect(left + 2, y, 1, 1) +
    rect(left + 1, y + 1, 1, 1) +
    rect(left, y + 2, 1, 1) +
    rect(left + 1, y + 3, 1, 1) +
    rect(left + 2, y + 4, 1, 1) +
    rect(left + 7, y, Math.round(inner * 0.42), 2)
  phone.text += rect(left + 7, y + 4, Math.round(inner * 0.26), 1)
  phone.online += rect(right - 3, y + 1, 3, 3)
  phone.line += rect(screen.x, y + 9, screen.w, 1)

  // The person's question, on the right.
  y += 15
  const bubble = Math.round(inner * 0.66)
  phone.surface += rounded(right - bubble, y, bubble, 12, 2)
  phone.text += lines(right - bubble + 4, y + 3, bubble - 8, [1, 0.62])

  // Claude's reply.
  y += 19
  phone.claude += spark(left, y)
  phone.text += rect(left + 10, y + 2, 16, 2)
  y += 11
  phone.text += lines(left, y, inner, [0.96, 0.82, 0.48])

  // The diff it made.
  y += 15
  const rows = [0, -1, 1, 1, 0] as const
  const widths = [0.7, 0.56, 0.86, 0.62, 0.44]
  const card = 9 + rows.length * 4
  phone.line += outline(left, y, inner, card)
  phone.ink += rect(left + 3, y + 3, 3, 3)
  phone.text += rect(left + 8, y + 4, Math.round(inner * 0.34), 1)
  phone.addedMark += rect(right - 15, y + 4, 5, 1)
  phone.removedMark += rect(right - 8, y + 4, 4, 1)
  phone.line += rect(left + 1, y + 8, inner - 2, 1)
  rows.forEach((kind, row) => {
    const top = y + 9 + row * 4
    const code = rect(
      left + 7,
      top + 1,
      Math.round((inner - 12) * widths[row]),
      2
    )
    if (kind === 1) {
      phone.added += rect(left + 1, top, inner - 2, 4)
      phone.addedMark += rect(left + 3, top + 1, 2, 2) + code
    } else if (kind === -1) {
      phone.removed += rect(left + 1, top, inner - 2, 4)
      phone.removedMark += rect(left + 3, top + 2, 2, 1) + code
    } else phone.text += code
  })

  // The request to run a command, with Deny and Allow.
  y += card + 5
  const request = 30
  phone.warning += outline(left, y, inner, request)
  phone.surface += rect(left + 1, y + 1, inner - 2, request - 2)
  phone.warning +=
    rect(left + 4, y + 4, 5, 4) +
    rect(left + 5, y + 8, 3, 1) +
    rect(left + 6, y + 9, 1, 1)
  phone.ink += rect(left + 12, y + 5, Math.round(inner * 0.46), 2)
  phone.text += rect(left + 12, y + 10, Math.round(inner * 0.6), 1)
  const button = Math.round((inner - 11) / 2)
  phone.line += outline(right - 4 - button * 2 - 3, y + request - 11, button, 7)
  phone.text += rect(
    right - 4 - button * 2 - 3 + Math.round(button / 2) - 4,
    y + request - 8,
    8,
    1
  )
  phone.ink += rounded(right - 4 - button, y + request - 11, button, 7, 1)
  phone.onInk += rect(
    right - 4 - Math.round(button / 2) - 4,
    y + request - 8,
    8,
    1
  )

  const composer = height - frame - 20
  // The composer, at the bottom of the screen.
  phone.line += outline(left - 1, composer, inner + 2, 13)
  phone.text +=
    rect(left + 3, composer + 6, 5, 1) +
    rect(left + 5, composer + 4, 1, 5) +
    rect(left + 11, composer + 6, Math.round(inner * 0.36), 1)
  phone.ink += rounded(right - 9, composer + 2, 9, 9, 2)
  phone.onInk +=
    rect(right - 5, composer + 4, 1, 5) +
    rect(right - 6, composer + 5, 3, 1) +
    rect(right - 7, composer + 6, 1, 1) +
    rect(right - 3, composer + 6, 1, 1)
  // The home bar.
  phone.ink += rect(middle - 12, height - frame - 4, 24, 1)
  return phone
}

/** The order the phone's parts are painted in, with each one's color. */
export const PHONE_PARTS: readonly { part: keyof Phone; fill: string }[] = [
  { part: "body", fill: "fill-foreground dark:fill-muted" },
  { part: "rim", fill: "fill-muted-foreground/60" },
  { part: "screen", fill: "fill-card" },
  { part: "added", fill: "fill-success/15" },
  { part: "removed", fill: "fill-destructive/15" },
  { part: "surface", fill: "fill-muted" },
  { part: "line", fill: "fill-border" },
  { part: "text", fill: "fill-muted-foreground/70" },
  { part: "ink", fill: "fill-foreground" },
  { part: "onInk", fill: "fill-card" },
  { part: "claude", fill: "fill-usage-claude" },
  { part: "addedMark", fill: "fill-success/80" },
  { part: "removedMark", fill: "fill-destructive/80" },
  { part: "warning", fill: "fill-warning" },
  { part: "online", fill: "fill-success" },
]
