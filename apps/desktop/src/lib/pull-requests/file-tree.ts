import type { ChangedFile } from "@/models/pull-request"

export type FileTreeNode =
  | {
      type: "folder"
      /** One or more folders joined, as `src/lib` when nothing else is in `src`. */
      name: string
      path: string
      children: FileTreeNode[]
      additions: number
      deletions: number
    }
  | { type: "file"; name: string; path: string; file: ChangedFile }

type Folder = Extract<FileTreeNode, { type: "folder" }>

/**
 * The changed files as folders, like an editor's sidebar: folders first,
 * then files, each by name, and a folder that only holds one folder is
 * joined with it so the tree stays shallow.
 */
export function buildFileTree(files: ChangedFile[]): FileTreeNode[] {
  const root: Folder = {
    type: "folder",
    name: "",
    path: "",
    children: [],
    additions: 0,
    deletions: 0,
  }
  for (const file of files) {
    const parts = file.path.split("/")
    let folder = root
    folder.additions += file.additions
    folder.deletions += file.deletions
    for (const [index, part] of parts.slice(0, -1).entries()) {
      const path = parts.slice(0, index + 1).join("/")
      let next = folder.children.find(
        (child): child is Folder =>
          child.type === "folder" && child.path === path
      )
      if (!next) {
        next = {
          type: "folder",
          name: part,
          path,
          children: [],
          additions: 0,
          deletions: 0,
        }
        folder.children.push(next)
      }
      next.additions += file.additions
      next.deletions += file.deletions
      folder = next
    }
    folder.children.push({
      type: "file",
      name: parts.at(-1) ?? file.path,
      path: file.path,
      file,
    })
  }
  return root.children.map(compact).sort(byKindThenName)
}

function compact(node: FileTreeNode): FileTreeNode {
  if (node.type === "file") return node
  let folder = node
  while (
    folder.children.length === 1 &&
    folder.children[0]?.type === "folder"
  ) {
    const only: Folder = folder.children[0]
    folder = { ...only, name: `${folder.name}/${only.name}` }
  }
  return {
    ...folder,
    children: folder.children.map(compact).sort(byKindThenName),
  }
}

function byKindThenName(a: FileTreeNode, b: FileTreeNode): number {
  if (a.type !== b.type) return a.type === "folder" ? -1 : 1
  return a.name.localeCompare(b.name)
}

/** The files in the order the tree shows them, so the diff follows it. */
export function flattenFileTree(nodes: FileTreeNode[]): string[] {
  return nodes.flatMap((node) =>
    node.type === "file" ? [node.path] : flattenFileTree(node.children)
  )
}

/** Every folder's path, to open or close them all at once. */
export function folderPaths(nodes: FileTreeNode[]): string[] {
  return nodes.flatMap((node) =>
    node.type === "folder" ? [node.path, ...folderPaths(node.children)] : []
  )
}
