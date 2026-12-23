import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
} from "d3-force"

type LayoutNode = {
  id: string
  community: number
  degree: number
  x: number
  y: number
}

export type LayoutRequest = {
  nodes: Pick<LayoutNode, "id" | "community" | "degree">[]
  links: { source: string; target: string }[]
}

export type GraphPosition = { id: string; x: number; y: number }

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

self.onmessage = ({ data }: MessageEvent<LayoutRequest>) => {
  const groups = new Map<number, { x: number; y: number; count: number }>()
  const spread = Math.max(75, Math.sqrt(data.nodes.length) * 17)
  const total = new Set(data.nodes.map(({ community }) => community)).size
  const nodes = data.nodes.map((node) => {
    let center = groups.get(node.community)
    if (!center) {
      const place = groups.size
      const distance = spread * Math.sqrt(place / Math.max(1, total - 1))
      center = {
        x: Math.cos(place * GOLDEN_ANGLE) * distance,
        y: Math.sin(place * GOLDEN_ANGLE) * distance,
        count: 0,
      }
      groups.set(node.community, center)
    }
    const index = center.count++
    const radius = Math.sqrt(index) * 9
    return {
      ...node,
      x: center.x + Math.cos(index * GOLDEN_ANGLE) * radius,
      y: center.y + Math.sin(index * GOLDEN_ANGLE) * radius,
    }
  })
  const simulation = forceSimulation(nodes)
    .force("charge", forceManyBody().strength(-34).distanceMax(90))
    .force(
      "x",
      forceX<LayoutNode>((node) => groups.get(node.community)?.x ?? 0).strength(
        0.16
      )
    )
    .force(
      "y",
      forceY<LayoutNode>((node) => groups.get(node.community)?.y ?? 0).strength(
        0.16
      )
    )
    .force(
      "collide",
      forceCollide<LayoutNode>(
        (node) => 4 + Math.min(8, Math.sqrt(node.degree))
      )
    )
    .force(
      "links",
      forceLink<
        LayoutNode,
        { source: string | LayoutNode; target: string | LayoutNode }
      >(data.links)
        .id((node) => node.id)
        .distance((link) => {
          const { source, target } = link
          return typeof source === "object" &&
            typeof target === "object" &&
            source.community === target.community
            ? 28
            : 115
        })
        // Links inside a community hold it together. The ones across only
        // nudge, or every cluster would collapse into one ball.
        .strength((link) => {
          const { source, target } = link
          return typeof source === "object" &&
            typeof target === "object" &&
            source.community === target.community
            ? 0.3
            : 0.006
        })
    )
    .stop()
  simulation.tick(nodes.length > 900 ? 110 : 155)
  self.postMessage(nodes.map(({ id, x, y }) => ({ id, x, y })))
}
