import { rect } from "@/lib/skyline"

/** Where a device stands, in pixels of the art. */
interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** A device drawn in pixels, one path per part so each takes a color. */
export interface Device {
  body: string
  screen: string
  /** A sidebar or a title bar, a shade darker than the screen. */
  panel: string
  /** What sits on the screen: lines of text and a composer. */
  lines: string
  /** The message the person sent, the one bright thing on the screen. */
  message: string
  /** The inside of that message. */
  text: string
}

/** A rectangle with its corner pixels left out. */
function rounded({ x, y, width, height }: Box): string {
  return rect(x + 1, y, width - 2, height) + rect(x, y + 1, width, height - 2)
}

/** A chat: the person's message on the right, a reply under it, a composer. */
function drawChat({
  x,
  y,
  width,
  height,
}: Box): Omit<Device, "body" | "screen" | "panel"> {
  const bubble = Math.min(30, width - 12)
  const left = x + 3
  const reply = [0.85, 0.72, 0.9, 0.5]
  const lines =
    reply
      .map((share, row) =>
        rect(left, y + 20 + row * 5, Math.round((width - 6) * share), 2)
      )
      .join("") + rect(x + 2, y + height - 8, width - 4, 6)
  return {
    lines,
    message: rounded({
      x: x + width - 3 - bubble,
      y: y + 6,
      width: bubble,
      height: 8,
    }),
    text: rect(x + width - bubble, y + 9, bubble - 8, 2),
  }
}

/** A laptop: its lid with rcode open on it, a sidebar and a chat, and its deck. */
export function drawComputer(at: Box): Device {
  const { x, y, width, height } = at
  const screen = { x: x + 3, y: y + 3, width: width - 6, height: height - 3 }
  const sidebar = 22
  const rows = [14, 11, 16, 9]
  const chat = drawChat({
    x: screen.x + sidebar,
    y: screen.y,
    width: screen.width - sidebar,
    height: screen.height,
  })
  return {
    body:
      rounded({ x, y, width, height: height + 2 }) +
      rect(x - 4, y + height, width + 8, 4) +
      rect(x - 3, y + height + 4, width + 6, 1),
    screen: rect(screen.x, screen.y, screen.width, screen.height),
    panel: rect(screen.x, screen.y, sidebar, screen.height),
    lines:
      chat.lines +
      rows
        .map((w, row) => rect(screen.x + 3, screen.y + 5 + row * 6, w, 2))
        .join(""),
    message: chat.message,
    text: chat.text,
  }
}

/** A phone with the same chat on it. */
export function drawPhone(at: Box): Device {
  const { x, y, width, height } = at
  const screen = { x: x + 3, y: y + 5, width: width - 6, height: height - 10 }
  const middle = x + Math.round(width / 2)
  const bar = 8
  const chat = drawChat({
    ...screen,
    y: screen.y + bar,
    height: screen.height - bar,
  })
  return {
    body: rounded(at),
    screen: rect(screen.x, screen.y, screen.width, screen.height),
    panel: rect(screen.x, screen.y, screen.width, bar),
    lines:
      chat.lines +
      rect(screen.x + 3, screen.y + 3, 14, 2) +
      rect(middle - 4, y + 2, 8, 1) +
      rect(middle - 6, y + height - 3, 12, 1),
    message: chat.message,
    text: chat.text,
  }
}

/** A tile with a border two pixels wide, and the inside it leaves. */
export function drawTile(at: Box): { border: string; inside: string } {
  const { x, y, width, height } = at
  return {
    border: rounded(at),
    inside: rect(x + 2, y + 2, width - 4, height - 4),
  }
}
