export type RouteInfo = {
  path: "/" | "/projects" | "/docs" | "/pull-requests"
  title: string
  description: string
}

export const routes = {
  newChat: {
    path: "/",
    title: "New chat",
    description: "Start a chat with any of your agents.",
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
} satisfies Record<string, RouteInfo>
