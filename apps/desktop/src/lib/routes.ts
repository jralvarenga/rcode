export type RouteInfo = {
  path: string
  title: string
  description: string
}

export const routes = {
  home: {
    path: "/",
    title: "Home",
    description: "Everything your agents are doing, in one place.",
  },
  projects: {
    path: "/projects",
    title: "Projects",
    description: "Folders and repos your agents work in.",
  },
  docs: {
    path: "/docs",
    title: "Docs",
    description: "Each project's Markdown vault, readable in Obsidian.",
  },
  pullRequests: {
    path: "/pull-requests",
    title: "Pull requests",
    description: "Pull requests opened by you and your agents.",
  },
  settings: {
    path: "/settings",
    title: "Settings",
    description: "Agents, appearance and keyboard shortcuts.",
  },
  newChat: {
    path: "/chats/new",
    title: "New chat",
    description: "Start a chat with any of your agents.",
  },
} satisfies Record<string, RouteInfo>

/**
 * Builds the path of a project page.
 */
export function projectPath(id: string): string {
  return `/projects/${id}`
}

/**
 * Builds the path of a chat page.
 */
export function chatPath(id: string): string {
  return `/chats/${id}`
}

/**
 * Resolves a history entry to the route it shows. Unknown project and chat
 * ids resolve to a generic project or chat page.
 */
export function resolveRoute(path: string): RouteInfo {
  const known = Object.values(routes).find((route) => route.path === path)
  if (known) {
    return known
  }
  if (path.startsWith("/projects/")) {
    return {
      path,
      title: "Project",
      description: "Chats, docs and memory for this project.",
    }
  }
  if (path.startsWith("/chats/")) {
    return { path, title: "Chat", description: "A direct chat with an agent." }
  }
  return routes.home
}
