import { Search } from "lucide-react"

import { GithubAvatar } from "@/components/github-avatar"
import { TopbarAction } from "@/components/topbar-action"

/**
 * Header of the main workspace, level with the traffic lights. Its empty
 * space drags the window and double-click zooms it. The left cluster lives in
 * `TopbarNav` so it stays put when the sidebar collapses under it.
 */
export function AppTopbar() {
  return (
    <header
      data-tauri-drag-region
      className="flex h-10 shrink-0 items-center justify-end gap-0.5 pr-2 select-none"
    >
      <TopbarAction label="Search (coming soon)" disabled>
        <Search />
      </TopbarAction>
      <GithubAvatar />
    </header>
  )
}
