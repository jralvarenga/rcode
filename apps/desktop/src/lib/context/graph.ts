import { z } from "zod"

export const contextGraphSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string(),
      label: z.string().nullish(),
      community: z.number().nullish(),
      community_name: z.string().nullish(),
      file_type: z.string().nullish(),
      kind: z.string().nullish(),
      source_file: z.string().nullish(),
      source_location: z.string().nullish(),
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
  kind: string
  path?: string
  location?: string
  degree: number
}

const MAX_VISIBLE_NODES = 1800
const MAX_VISIBLE_LINKS = 10_000

export function knowledgeGraph(input: SourceGraph) {
  const byId = new Map<string, GraphNode>()
  const communities = new Map<number, { name?: string; nodes: GraphNode[] }>()
  for (const row of input.nodes) {
    const node = {
      id: row.id,
      label: row.label || row.source_file?.split(/[/\\]/).at(-1) || row.id,
      community: row.community ?? -1,
      kind: row.kind ?? row.file_type ?? "unknown",
      path: row.source_file ?? undefined,
      location: row.source_location ?? undefined,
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
    const anchor = group.nodes.find((node) => node.kind === "code")
    return {
      id,
      name:
        group.name ??
        (id === -1
          ? "Ungrouped"
          : ((anchor ?? group.nodes[0])?.label ?? `Community ${id}`)),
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
    // Reserve room across communities, then allocate the rest by connectivity.
    const perGroup = Math.max(
      1,
      Math.min(12, Math.floor(MAX_VISIBLE_NODES / groups.length))
    )
    const others: GraphNode[] = []
    for (const group of groups) {
      if (nodes.length < MAX_VISIBLE_NODES)
        nodes.push(...group.nodes.slice(0, perGroup))
      others.push(...group.nodes.slice(perGroup))
    }
    others.sort(byImportance)
    nodes.push(...others.slice(0, MAX_VISIBLE_NODES - nodes.length))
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

export function findNodes(graph: KnowledgeGraph, query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const matches = [...graph.byId.values()].flatMap((node) => {
    const label = node.label.toLowerCase()
    const path = node.path?.toLowerCase()
    if (words.every((word) => label.includes(word)))
      return [{ node, rank: label === words.join(" ") ? 0 : 1 }]
    if (
      path &&
      words.every((word) => label.includes(word) || path.includes(word))
    )
      return [{ node, rank: 2 }]
    return []
  })
  return matches
    .sort((a, b) => a.rank - b.rank || byImportance(a.node, b.node))
    .slice(0, 25)
    .map(({ node }) => node)
}

export function nodeKind(node: GraphNode) {
  switch (node.kind) {
    case "pull_request":
      return "Pull request"
    case "request":
      return "Request"
    case "work":
      return "Work summary"
    case "code":
      return "Code"
    case "folder":
      return "Folder"
    case "repository":
      return "Repository"
    default:
      return "Document"
  }
}

export const communityColor = (index: number) =>
  `--knowledge-color-${(index % 10) + 1}`
