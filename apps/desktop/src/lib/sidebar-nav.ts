import {
  BookOpen,
  CircleDot,
  Folders,
  GitPullRequest,
  House,
  type LucideIcon,
  SquareTerminal,
  Workflow,
} from "lucide-react"

import { DOCS_TAB } from "@/lib/chat/tabs"
import { type RouteInfo, routes } from "@/lib/routes"

export interface NavEntry {
  route: RouteInfo
  icon: LucideIcon
  iconClassName: string
  /** Whether the pages under it make it current too. */
  hasPages?: boolean
  /** The app tab it opens in, when it has one. */
  tab?: string
}

/** The pages at the top of the sidebar, in order. */
export const navEntries: readonly NavEntry[] = [
  { route: routes.home, icon: House, iconClassName: "text-nav-new-chat" },
  {
    route: routes.projects,
    icon: Folders,
    iconClassName: "text-nav-projects",
    // A project has no row of its own.
    hasPages: true,
  },
  {
    route: routes.docs,
    icon: BookOpen,
    iconClassName: "text-nav-docs",
    tab: DOCS_TAB,
  },
  {
    route: routes.workflows,
    icon: Workflow,
    iconClassName: "text-nav-workflows",
    hasPages: true,
  },
  {
    route: routes.terminals,
    icon: SquareTerminal,
    iconClassName: "text-nav-terminals",
    hasPages: true,
  },
]

/** The pages at its foot, between Settings and Usage, as in T3 Code. */
export const footerEntries: readonly NavEntry[] = [
  {
    route: routes.pullRequests,
    icon: GitPullRequest,
    iconClassName: "text-nav-prs",
    // A pull request has no button of its own.
    hasPages: true,
  },
  {
    route: routes.issues,
    icon: CircleDot,
    iconClassName: "text-nav-issues",
    hasPages: true,
  },
]
