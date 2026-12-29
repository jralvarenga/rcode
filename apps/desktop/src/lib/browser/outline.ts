/** A node of the accessibility tree, as the DevTools protocol gives it. */
export type AxNode = {
  nodeId: string
  parentId?: string
  childIds?: string[]
  ignored?: boolean
  role?: { value?: unknown }
  name?: { value?: unknown }
  value?: { value?: unknown }
  properties?: { name: string; value: { value?: unknown } }[]
  backendDOMNodeId?: number
}

/** The page of a frame, by the element that holds it. */
export type FrameNodes = { owner: number | undefined; nodes: AxNode[] }

const MAX_LENGTH = 20_000
const MAX_NAME = 200
/** Roles that say nothing by themselves. */
const PLAIN = new Set(["generic", "none", "InlineTextBox", "LineBreak"])
const STATES = [
  "checked",
  "disabled",
  "expanded",
  "focused",
  "invalid",
  "level",
  "pressed",
  "required",
  "selected",
]

const asText = (value: unknown) =>
  value === undefined || value === null
    ? ""
    : String(value).replace(/\s+/g, " ").trim()
const clip = (text: string) =>
  text.length > MAX_NAME ? `${text.slice(0, MAX_NAME)}…` : text

function readStates(node: AxNode): string {
  return (node.properties ?? [])
    .filter(({ name }) => STATES.includes(name))
    .flatMap(({ name, value: { value } }) => {
      if (value === false || value === "false" || value === undefined) return []
      return value === true || value === "true"
        ? [` [${name}]`]
        : [` [${name}=${String(value)}]`]
    })
    .join("")
}

/**
 * Writes a page as an indented outline, one element a line, with a ref to act
 * on each. Playwright's agents read pages in this shape as well.
 */
export function writeOutline(page: AxNode[], frames: FrameNodes[] = []) {
  const lines: string[] = []
  let length = 0
  let isCut = false
  const add = (depth: number, line: string) => {
    if (isCut) return
    const text = `${"  ".repeat(depth)}- ${line}`
    if (length + text.length > MAX_LENGTH) {
      isCut = true
      return
    }
    length += text.length + 1
    lines.push(text)
  }

  const write = (nodes: AxNode[], start: number) => {
    const byId = new Map(nodes.map((node) => [node.nodeId, node]))
    const visit = (node: AxNode, depth: number, said: string) => {
      if (isCut) return
      const role = asText(node.role?.value)
      const name = clip(asText(node.name?.value))
      const value = clip(asText(node.value?.value))
      let inside = depth
      let heard = said
      if (role === "StaticText") {
        // A link's or button's name already says its text.
        if (name && !said.includes(name)) add(depth, `text: ${name}`)
        return
      }
      const isShown =
        !node.ignored &&
        role !== "RootWebArea" &&
        (!PLAIN.has(role) || Boolean(name && role === "generic"))
      if (isShown) {
        const ref =
          node.backendDOMNodeId === undefined
            ? ""
            : ` [ref=e${node.backendDOMNodeId}]`
        const label = name ? ` ${JSON.stringify(name)}` : ""
        add(
          depth,
          `${role}${label}${ref}${readStates(node)}${value ? `: ${value}` : ""}`
        )
        inside = depth + 1
        heard = name
      }
      const frame = frames.find(
        ({ owner }) => owner !== undefined && owner === node.backendDOMNodeId
      )
      if (frame) write(frame.nodes, inside)
      else if (role === "Iframe" && !node.childIds?.length) {
        add(inside, "text: (a page of another site, which can't be read here)")
      }
      for (const id of node.childIds ?? []) {
        const child = byId.get(id)
        if (child) visit(child, inside, heard)
      }
    }
    for (const node of nodes) {
      if (!node.parentId || !byId.has(node.parentId)) visit(node, start, "")
    }
  }

  write(page, 0)
  if (isCut) {
    lines.push("- text: (cut here; read the rest with preview_evaluate)")
  }
  return lines.join("\n")
}
