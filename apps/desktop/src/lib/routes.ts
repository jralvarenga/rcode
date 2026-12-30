export type RouteInfo = {
  path:
    | "/"
    | "/new"
    | "/projects"
    | "/docs"
    | "/pull-requests"
    | "/issues"
    | "/workflows"
    | "/terminals"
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
  issues: {
    path: "/issues",
    title: "Issues",
    description:
      "Yours on GitHub, GitLab, Linear, Jira, ClickUp and Azure DevOps.",
  },
  workflows: {
    path: "/workflows",
    title: "Workflows",
    description: "Steps your agents go through, and what waits for you.",
  },
  terminals: {
    path: "/terminals",
    title: "Terminals",
    description: "Every terminal open on this computer, and what it serves.",
  },
} satisfies Record<string, RouteInfo>
