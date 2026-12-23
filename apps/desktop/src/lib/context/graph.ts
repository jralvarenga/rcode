import { z } from "zod"

import { changeKinds } from "@/models/change-record"

const nodeKinds = z.enum([...changeKinds, "pull_request"])

export const contextGraphSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string(),
      label: z.string().nullish(),
      community: z.number().nullish(),
      community_name: z.string().nullish(),
      kind: z.string().nullish(),
      summary: z.string().nullish(),
    })
  ),
  links: z.array(
    z.object({
      source: z.string(),
      target: z.string(),
      relation: z.string().nullish(),
      confidence: z.string().nullish(),
    })
  ),
})

type SourceGraph = z.infer<typeof contextGraphSchema>
export type GraphLink = SourceGraph["links"][number]

export type GraphNode = {
  id: string
  label: string
  community: number
  kind: z.infer<typeof nodeKinds>
  area: string
  summary: string
  degree: number
}

const MAX_VISIBLE_NODES = 1800
const MAX_VISIBLE_LINKS = 10_000

export function knowledgeGraph(input: SourceGraph) {
  const byId = new Map<string, GraphNode>()
  const communities = new Map<number, { name?: string; nodes: GraphNode[] }>()
  for (const row of input.nodes) {
    const kind = nodeKinds.safeParse(row.kind)
    if (!kind.success || !row.label) continue
    const node: GraphNode = {
      id: row.id,
      label: row.label,
      community: row.community ?? -1,
      kind: kind.data,
      area: row.community_name ?? "General",
      summary: row.summary ?? "",
      degree: 0,
    }
    byId.set(node.id, node)
    const group = communities.get(node.community) ?? { nodes: [] }
    group.nodes.push(node)
    group.name ??= row.community_name || undefined
    communities.set(node.community, group)
  }

  const connected = new Map<string, GraphLink[]>()
  const linkKeys = new Set<string>()
  const links = input.links.filter((link) => {
    const source = byId.get(link.source)
    const target = byId.get(link.target)
    const key = JSON.stringify([link.source, link.target, link.relation])
    if (!source || !target || source === target || linkKeys.has(key))
      return false
    linkKeys.add(key)
    source.degree++
    target.degree++
    for (const id of [source.id, target.id]) {
      const list = connected.get(id)
      if (list) list.push(link)
      else connected.set(id, [link])
    }
    return true
  })

  const ordered = [...communities].map(([id, group]) => {
    group.nodes.sort(byImportance)
    return {
      id,
      name: group.name ?? "General",
      nodes: group.nodes,
    }
  })
  ordered.sort((a, b) => b.nodes.length - a.nodes.length || a.id - b.id)

  return { byId, communities: ordered, links, connected }
}

export type KnowledgeGraph = ReturnType<typeof knowledgeGraph>

function byImportance(a: GraphNode, b: GraphNode) {
  return (
    b.degree - a.degree ||
    a.label.localeCompare(b.label) ||
    a.id.localeCompare(b.id)
  )
}

export function visibleGraph(
  graph: KnowledgeGraph,
  hidden: ReadonlySet<number>,
  spotlight?: string
) {
  const groups = graph.communities.filter(({ id }) => !hidden.has(id))
  const eligible = groups.reduce(
    (total, group) => total + group.nodes.length,
    0
  )
  const nodes: GraphNode[] = []
  if (eligible <= MAX_VISIBLE_NODES) {
    for (const group of groups) nodes.push(...group.nodes)
  } else {
    // Each community keeps a share of the room in proportion to its size,
    // filled outward from its best-connected nodes, so the overview still
    // shows how its nodes link up instead of scattered hubs.
    const share = MAX_VISIBLE_NODES / eligible
    const taken = new Set<string>()
    for (const group of groups) {
      const room = Math.max(1, Math.floor(group.nodes.length * share))
      for (const node of neighborhood(graph, group.nodes, room)) {
        taken.add(node.id)
        nodes.push(node)
      }
    }
    const others = groups
      .flatMap((group) => group.nodes)
      .filter(({ id }) => !taken.has(id))
      .sort(byImportance)
    nodes.push(
      ...others.slice(0, Math.max(0, MAX_VISIBLE_NODES - nodes.length))
    )
  }

  const ids = new Set(nodes.map(({ id }) => id))
  const focused = spotlight ? graph.byId.get(spotlight) : undefined
  if (focused && !hidden.has(focused.community) && !ids.has(focused.id)) {
    const last = nodes.pop()
    if (last) ids.delete(last.id)
    nodes.push(focused)
    ids.add(focused.id)
  }

  const links: GraphLink[] = []
  const omittedLinks = graph.links.reduce((count, link) => {
    if (!ids.has(link.source) || !ids.has(link.target)) return count
    if (links.length >= MAX_VISIBLE_LINKS) return count + 1
    links.push(link)
    return count
  }, 0)
  return { nodes, links, limited: nodes.length < eligible || omittedLinks > 0 }
}

/** Up to `room` nodes of one community, breadth first from its hubs. */
function neighborhood(
  graph: KnowledgeGraph,
  members: GraphNode[],
  room: number
) {
  const community = members[0]?.community
  const picked: GraphNode[] = []
  const seen = new Set<string>()
  for (const seed of members) {
    if (picked.length >= room) break
    if (seen.has(seed.id)) continue
    seen.add(seed.id)
    const queue = [seed]
    while (queue.length && picked.length < room) {
      const node = queue.shift() as GraphNode
      picked.push(node)
      const next: GraphNode[] = []
      for (const link of graph.connected.get(node.id) ?? []) {
        const other = graph.byId.get(
          link.source === node.id ? link.target : link.source
        )
        if (other && other.community === community && !seen.has(other.id)) {
          seen.add(other.id)
          next.push(other)
        }
      }
      queue.push(...next.sort(byImportance))
    }
  }
  return picked
}

export function findNodes(graph: KnowledgeGraph, query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const matches = [...graph.byId.values()].flatMap((node) => {
    const label = node.label.toLowerCase()
    if (words.every((word) => label.includes(word)))
      return [{ node, rank: label === words.join(" ") ? 0 : 1 }]
    const searchable = [label, node.area, node.summary].join(" ").toLowerCase()
    if (words.every((word) => searchable.includes(word)))
      return [{ node, rank: 2 }]
    return []
  })
  return matches
    .sort((a, b) => a.rank - b.rank || byImportance(a.node, b.node))
    .slice(0, 25)
    .map(({ node }) => node)
}

/** Returns the display label for a change or pull request. */
export function nodeKind(node: GraphNode): string {
  return node.kind === "pull_request"
    ? "Pull request"
    : node.kind[0]?.toUpperCase() + node.kind.slice(1)
}

export const communityColor = (index: number) => `--graph-${(index % 10) + 1}`
