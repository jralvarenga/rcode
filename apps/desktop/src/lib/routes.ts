export type RouteInfo = {
  path:
    | "/"
    | "/new"
    | "/projects"
    | "/docs"
    | "/pull-requests"
    | "/terminals"
    | "/devices"
  title: string
  description: string
}

export const routes = {
  home: {
    path: "/",
    title: "Home",
    description: "Your agents, limits and pull requests at a glance.",
  },
  newChat: {
    path: "/new",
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
  devices: {
    path: "/devices",
    title: "Devices",
    description: "Open local iOS and Android virtual devices.",
  },
  terminals: {
    path: "/terminals",
    title: "Terminals",
    description: "Every terminal open on this computer, and what it serves.",
  },
} satisfies Record<string, RouteInfo>
