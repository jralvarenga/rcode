import { RoutePlaceholder } from "@/components/route-placeholder"
import { useNavigationHistory } from "@/contexts/navigation-history"
import { routes } from "@/lib/routes"
import { NewChatPage } from "@/pages/new-chat-page"

/** Renders the active screen and lets new chat own its scroll and padding. */
export function RouteView() {
  const { current } = useNavigationHistory()
  if (current === routes.newChat.path) return <NewChatPage />
  return (
    <div className="min-h-0 flex-1 overflow-auto p-6">
      <RoutePlaceholder />
    </div>
  )
}
