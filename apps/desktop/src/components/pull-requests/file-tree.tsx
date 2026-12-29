import { cn } from "@repo/ui/lib/utils"
import {
  Check,
  ChevronRight,
  FileMinus,
  FilePen,
  FilePlus,
  FileSymlink,
  MessageSquare,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"

import type { FileTreeNode } from "@/lib/pull-requests/file-tree"
import type { ViewedState } from "@/lib/pull-requests/viewed-files"

interface Props {
  nodes: FileTreeNode[]
  activePath: string | undefined
  closed: ReadonlySet<string>
  comments: ReadonlyMap<string, number>
  /** Which files are viewed, where they can be marked. */
  viewed?: ReadonlyMap<string, ViewedState>
  onToggle: (path: string) => void
  onSelect: (path: string) => void
}

/**
 * The changed files as folders. The file in view is marked as the diff
 * scrolls, and a click scrolls the diff to it.
 */
export function FileTree(props: Props) {
  return (
    <ul aria-label="Changed files" className="flex flex-col">
      {props.nodes.map((node) => (
        <TreeRow depth={0} key={node.path} node={node} {...props} />
      ))}
    </ul>
  )
}

function TreeRow({
  node,
  depth,
  ...props
}: Props & { node: FileTreeNode; depth: number }) {
  const reduceMotion = useReducedMotion()
  const indent = { paddingLeft: `${depth * 12 + 8}px` }

  if (node.type === "folder") {
    const isOpen = !props.closed.has(node.path)
    return (
      <li>
        <button
          aria-expanded={isOpen}
          className="group/row flex h-7 w-full items-center gap-1 rounded-md pr-2 text-left text-sm text-muted-foreground transition-colors duration-100 outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
          onClick={() => props.onToggle(node.path)}
          style={indent}
          title={node.path}
          type="button"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 transition-transform duration-250 ease-panel motion-reduce:transition-none",
              isOpen && "rotate-90"
            )}
          />
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
        </button>
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-250 ease-panel motion-reduce:transition-none",
            isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          )}
          inert={!isOpen}
        >
          <ul className="min-h-0 overflow-hidden">
            {node.children.map((child) => (
              <TreeRow
                depth={depth + 1}
                key={child.path}
                node={child}
                {...props}
              />
            ))}
          </ul>
        </div>
      </li>
    )
  }

  const { file } = node
  const isActive = props.activePath === node.path
  const count = props.comments.get(node.path) ?? 0
  const { icon: Icon, className, label } = changeStyles(file.change)
  const viewed = props.viewed?.get(node.path)
  const viewedWords =
    viewed === "viewed"
      ? ", viewed"
      : viewed === "changed"
        ? ", changed since viewed"
        : ""
  return (
    <li>
      <button
        aria-current={isActive ? "true" : undefined}
        className="group/row relative flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onClick={() => props.onSelect(node.path)}
        style={{ paddingLeft: `${depth * 12 + 10}px` }}
        title={`${node.path} (${label}${viewedWords})`}
        type="button"
      >
        {isActive ? (
          <motion.span
            aria-hidden="true"
            className="absolute inset-0 rounded-md bg-muted"
            layoutId="pull-request-file"
            transition={
              reduceMotion
                ? { duration: 0 }
                : { type: "spring", duration: 0.3, bounce: 0.1 }
            }
          />
        ) : (
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-md transition-colors duration-100 group-hover/row:bg-muted/60 motion-reduce:transition-none"
          />
        )}
        {viewed === "viewed" ? (
          <Check
            aria-label={`${label}, viewed`}
            className="relative size-3.5 shrink-0 text-success"
            role="img"
          />
        ) : (
          <Icon
            aria-label={viewed === "changed" ? `${label} since viewed` : label}
            className={cn(
              "relative size-3.5 shrink-0",
              viewed === "changed" ? "text-warning" : className
            )}
            role="img"
          />
        )}
        <span
          className={cn(
            "relative min-w-0 flex-1 truncate",
            isActive
              ? "text-foreground"
              : viewed === "viewed"
                ? "text-muted-foreground"
                : "text-foreground/80",
            file.change === "deleted" && "line-through decoration-foreground/30"
          )}
        >
          {node.name}
        </span>
        {count ? (
          <span
            className="relative flex shrink-0 items-center gap-0.5 font-mono text-xs text-muted-foreground"
            title={`${count} ${count === 1 ? "comment" : "comments"}`}
          >
            <MessageSquare aria-hidden="true" className="size-3" />
            {count}
          </span>
        ) : null}
        <span className="relative flex shrink-0 gap-1 font-mono text-[11px] tabular-nums">
          {file.additions ? (
            <span className="text-success">+{file.additions}</span>
          ) : null}
          {file.deletions ? (
            <span className="text-destructive">−{file.deletions}</span>
          ) : null}
        </span>
      </button>
    </li>
  )
}

function changeStyles(change: string) {
  switch (change) {
    case "added":
      return { icon: FilePlus, className: "text-success", label: "added" }
    case "deleted":
      return {
        icon: FileMinus,
        className: "text-destructive",
        label: "deleted",
      }
    case "renamed":
    case "copied":
      return {
        icon: FileSymlink,
        className: "text-nav-projects",
        label: change,
      }
    default:
      return {
        icon: FilePen,
        className: "text-muted-foreground",
        label: "changed",
      }
  }
}
